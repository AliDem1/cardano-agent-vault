# THREAT MODEL — cardano-agent-vault Slice 1

Scope: vault core + Minswap V2 place-only adapter. Every edge maps to a test in `contracts/lib/*.test.ak` or a written disposition. Update per slice; audit scope diffs reference this file.

## Adopted edges (from the verified Gendo spike — RESEARCH.md §7)

| # | Edge | Disposition |
|---|---|---|
| E1 | Attacker-named receivers/canceller in order datum | **Tested**: adapter requires `canceller = OAMWithdrawScript(our_hash)`, `success_receiver = refund_receiver = vault address` (`placement_wrong_canceller_*`, `placement_attacker_*_receiver` tests) |
| E2 | Unconstrained Minswap cancel outputs | **Design**: canceller is our adapter script; Slice-1 has no withdraw handler → cancels impossible except Minswap's own expired path (refund → `refund_receiver` = vault) |
| E3 | Fake/agent-created pool | **Tested**: `placement_pool_not_allowed` — pool allowlist in grant |
| E4 | Sandwich / `minimum_receive`≈0 | **Bounded**: caps bound total outflow; oracle floor deferred (needs trust dependency — Gendo §5); documented residual: within caps, a bad price is the owner's granted risk. `minimum_receive` is Minswap-enforced at execution |
| E5 | Inflated batcher fee | **Tested**: `placement_fee_over_cap`, `placement_fee_zero_refused`; fee counted in vault outflow accounting |
| E6 | Missing expiry / never-killable orders | **Tested**: `placement_no_expiry_refused`, `placement_not_killable_refused`, `placement_expiry_too_far`, `placement_tip_too_big` |
| E7 | Disallowed steps (Donation/PartialSwap/MultiRouting) | **Tested**: `placement_stop_loss_refused` (+ rule: discriminant 0 only, `list.has(grant.steps, 0)`) |
| E8 | Datum-by-hash / reference script on order output | **Tested**: `placement_order_with_reference_script_refused`; inline datum required (`_ -> False` for non-inline) |
| E9 | Proceeds become treasury (untagged) | **Design**: Slice-1 proceeds land as vault treasury (NoDatum at vault address is NOT a continuation → counted as spent, capped); agent cannot claim (no claim path exists) |
| E10 | Cross-allowance claiming | **N/A Slice-1** (no claim path at all; arrives Slice-3 with tagged claims — Gendo I4 design kept) |
| E11 | Adapter stake-credential griefing | **N/A Slice-1** (no stake registration in the trigger design); OQ-1 probe decides Slice-2 handling |
| E12 | Adapter swap/upgrade | **Design**: owner-threshold config change; pinned hashes; audit per adapter |
| E13 | Protocol upgrade changes `order_script` | **Design**: pinned in `ConfigDatum.adapters`; mismatch → no orders until re-pin (fail closed) |
| E14 | Cross-agent cancel griefing | **N/A Slice-1** (no cancel path); Slice-2 rule kept: cancel requires that allowance's agent or owners |
| E15 | In-flight orders at pause/revoke | **Partial**: pause blocks new AgentSpend; Slice-1 has no in-flight cancel; expiry refunds to vault regardless |
| E16 | Multiple orders in one tx (double satisfaction) | **Tested**: `placement_two_valid_orders` (each validated independently against the single allowance input); vault side: single-allowance-input rule (`agent_spend_two_allowance_inputs`) |
| E17 | Plutus V2 protocol scripts alongside V3 under PV11 | **Gendo-verified on preprod** (tx `05b27551…`); re-verify in our own preprod runs |
| E18 | Batcher censorship/delay | **Availability only**: expiry + anyone-can-refund bounds stuck funds (Minswap `CancelExpiredOrderByAnyone` → refund_receiver = vault) |
| E19 | Malformed order datum locks funds forever | **Tested**: `placement_malformed_order_datum_crashes` (decode crash = rejection); exact-schema mirror + **OQ-2 golden-vector gate** against real Minswap datums before preprod |

## New edges (this project)

| # | Edge | Disposition |
|---|---|---|
| E20 | min-ADA on order/proceeds/trigger/allowance UTxOs | SDK builder responsibility (tx-doctor-calibrated CIP-55 formula); adapter additionally requires order ADA ≥ `max_batcher_fee` (`placement_ada_below_batcher_fee`); validator-side min-ADA re-verification pending devnet |
| E21 | Devnet/mainnet divergence | Reports state environment; burst tests on Yaci (deterministic) + preprod (real batchers) — pending |
| E22 | MCP tool-poisoning | MCP server re-validates limits locally before any signing tool runs; tool results are data, never instructions; `execute` path requires signer-daemon + in-bounds re-check (SDK-side, tested) |
| E23 | Allowance-datum forgery via planted UTxO | **Documented residual for Slice-1**: an attacker can create an Allowance-datum UTxO at the vault address with permissive caps — but it holds only attacker funds, spending it is capped by its own datum + adapter rules, and no victim value moves. Fix = vault-minted allowance token (Slice-3, Gendo design). Tracked, not silent. NOTE: the config-forgery sibling of this edge was NOT residual — it moved victim value and is fixed by the E30 pin |
| E24 | Window-boundary bursts | **Eliminated by design**: single fixed window, no rollover (SPEC §18.1); sliding window = PV-803 |
| E25 | Unauthenticated allowance creation (E23 sibling) | Same disposition as E23; owner tooling must filter vault-address UTxOs by provenance (allowance token) once Slice-3 lands |
| E26 | Recursion base-case bugs (found during development: `all_orders_valid` once rejected every happy path) | Fixed + guarded by explicit `placement_no_orders_refused` and `placement_valid` tests; audit note: check every recursion's base case |
| E27 | Trigger-UTxO exhaustion (liveness) | Trigger cycle is self-sustaining (replacement ≥ spent required by `trigger_replaced`); if an owner forgets replacements, placement halts — liveness, not safety; CLI surfaces trigger balance |
| E28 | Window unit mismatch (slots vs POSIX ms — OQ-3) | Vault logic is unit-agnostic; SDK writes both datum windows and tx validity in the same unit; devnet probe pins the unit before preprod |
| E29 | Deny-by-default completeness | Every check returns False on missing/foreign data; foreign datums skipped via constr guards, never mis-decoded (`datum_constr_indices` gate test) |
| E30 | **Planted config → forged owner authority + pause bypass** (found in production-standard review, 2026-12-19) | **FIXED + tested**: outputs at a script address are free to create (E23's fact), so an attacker can plant a look-alike `Config` datum and reference it instead of the real one. Pre-fix this granted forged owner authority (owner_path had no accounting — `OwnerManage{Sweep}` over a victim allowance input = theft) and allowed pause bypass (reference an unpaused copy). Fix: `AllowanceDatum.config_ref = (tx_id, output_index)` pins the legit Config UTxO; `config_pinned_ok` authenticates the tx's single reference input against the pin on EVERY path that reads config (agent, co-signed, owner, adapter). Owner actions are anchored to exactly one allowance INPUT (treasury inputs ride along in the same tx; treasury-only ops fail closed until the Slice-3 beacon/token design). Tx-id identities are hash preimages — unforgeable. Regressions: `attack_planted_config_owner_sweep`, `attack_planted_config_pause_bypass`, `placement_pinned_config_required`, `owner_sweep_treasury_only_denied`, `owner_sweep_two_anchors_denied`. Rotation semantics: rotating the config invalidates allowances pinned to the old UTxO (fail closed) until owners re-issue. Residual (accepted, E23-class): a planted allowance pinning the REAL config lets its holder place orders with THEIR OWN funds whose receivers point at the vault — a donation, no victim value moves. |
| E31 | **Trigger-token escape** (found in adversarial rule review, 2026-12-19): `trigger_replaced` bounded only ADA — a token-bearing trigger (owner misconfig / out-of-band send to the adapter address) could route its tokens to non-adapter outputs, escaping allowance-cap application entirely. | **FIXED + mutation-proven**: the adapter now requires every non-ADA trigger asset to be preserved in adapter-address outputs (aggregate ≥ trigger qty); the ADA rule is byte-identical. Regressions: `placement_trigger_tokens_must_not_escape` (RED before the fix; mutation-disabling the preservation flips exactly this test), `placement_trigger_tokens_preserved_in_cycle_accepted` (positive control). Ledger conservation ⇒ only the spender's own inbound tokens could ever leak; trigger-borne tokens cannot. ADA-only triggers (the norm) are unaffected (empty asset list). |

## Open questions (gates)

- **OQ-1** (Slice-2): does withdraw-zero from an unregistered script credential trigger the withdraw handler? Devnet probe; if registration is required → gated `publish` handler.
- **OQ-2** (pre-gate): **RESOLVED 2026-12-19** — 451/486 real mainnet order datums decode field-identically + re-encode byte-identically through the frozen-release mirror; 35 structurally foreign datums (older versions / non-order objects sharing the credential) all fail closed. Ledger-vs-Aiken question settled: Aiken compact-constr-tag conventions, byte-exact. Evidence + re-runnable tool: docs/VERIFIED_API_FACTS.md §OQ-2 + scripts/verify-minswap-real-datums.mjs.
- **OQ-3** (pre-gate): **RESOLVED 2026-12-19 (authoritative sources, no probe needed for the unit itself)** — Plutus V3 scripts see `tx.validity_range` in **POSIX milliseconds**: the tx body carries slots (TTL/validity-start, phase-1/consensus), and the ledger converts each finite bound to the POSIX time its slot starts at (cardano-ledger Conway `TxInfo.hs`, linked from the official developer portal's validity-range-normalization pattern; lower bound inclusive, upper exclusive; only 4 shapes exist for V3 txs). Our logic is unit-agnostic (pure comparisons) — SDK/CLI/MCP parameters now document POSIX ms explicitly. Devnet probe downgraded to empirical confirmation (E2E checklist, belt-and-suspenders). Minswap-specific item RESOLVED FROM SOURCE: their frozen `utils.ak` caps validity windows at `10 * 60 * 1000` (ms) and compares order expiry against validity-range-derived times — Minswap expiry = POSIX ms, same unit our SDK writes. Only E18 cancel-scheduling liveness remains empirically observable (optional preprod item).

## Safety invariants (recap — SPEC §5)

I1 vault owns positions · I2 outflow = input − continuation, exact · I3 turnover budget (proceeds never restore headroom) · I4 claim ≠ spend · I5 stable vault address · I6 fail closed · I7 server affects liveness, never custody.