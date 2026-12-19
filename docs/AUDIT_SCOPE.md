# AUDIT SCOPE — Slice 1 (MVP)

**Purpose:** define exactly what an auditor reviews for Slice-1, what is explicitly out, and the evidence bundled with the code. Updated per slice (audit-scope diff discipline from the Gendo spike).

## In scope

### Contracts (`contracts/`, Aiken 1.1.24, Plutus V3, Conway)
1. **`lib/types.ak`** — datum/redeemer schema: `AssetKey`, `AssetCap`, `AdapterRef`, `AdapterGrant`, `ConfigDatum`, `AllowanceDatum` (incl. **`config_ref: (ByteArray, Int)` — the E30 config-authenticity pin**, added in 0.2.0), `VaultDatum` (Config=0, Allowance=1), `OwnerAction`, `VaultRedeemer` (AgentSpend=0, CoSignedSpend=1, OwnerManage=2). CBOR encoding contract: SPEC.md §18.1/§18.3.
2. **`lib/vault_logic.ak` + `validators/vault.ak`** — the vault core:
   - Path matrix (SPEC §18.2): AgentSpend / CoSignedSpend / OwnerManage{Sweep, UpdateConfig, SetPaused, Revoke}.
   - Deny-by-default datum guards (constr index + field count) before typed decode.
   - Witness rules: agent key (AgentSpend), agent + owner threshold (CoSignedSpend), owner threshold (OwnerManage).
   - Window enforcement via tx validity subset (finite bounds required).
   - Accounting: spent = allowance input − continuation; per-asset tx caps (ADA entry REQUIRED for ADA outflow), window caps + monotonic `window_spent`, `max_fee`, continuation datum must equal the computed expected state exactly.
   - Shape rules: single allowance input; other inputs only at pinned adapter addresses (triggers); no mint/withdrawals/certs/votes/proposals/donations on agent paths; order outputs ⟺ trigger spent; grants required per adapter; co-signed path refuses order destinations (Slice-1).
   - **E30 config authentication**: `config_pinned_ok` verifies the tx's single reference config input IS the UTxO pinned in the spent allowance (`config_ref`); agent/co-signed paths check it before any rule reads config; owner actions are anchored to exactly one allowance INPUT (treasury-only owner txs fail closed until the Slice-3 beacon/token design). Attack regressions: `attack_planted_config_owner_sweep`, `attack_planted_config_pause_bypass`.
3. **`lib/minswap_types.ak`** — mirror of Minswap V2 wire schema (`minswap-dex-v2@c3293ad`, v2.0.0 official release; repo verified frozen). All 11 OrderStep variants mirrored for decode fidelity.
4. **`lib/minswap_rules.ak` + `validators/minswap_adapter.ak`** — place-only adapter:
   - Trigger design: spending a UTxO at the adapter address; own hash extracted from the trigger input's address credential; replacement trigger required (≥ lovelace).
   - **E31 trigger-token preservation**: the trigger cycle bounds ADA (single replacement output ≥ trigger lovelace) AND every non-ADA trigger asset (aggregate across adapter-address outputs ≥ trigger qty) — tokens cannot leak from token-bearing triggers into cap-free outputs.
   - Order rules R1–R8 (SPEC §6.3): exact-schema decode (crash = reject), canceller = `OAMWithdrawScript(our_hash)`, receivers = vault address, step ∈ grant ∩ {SwapExactIn, killable}, pool allowlist, fee bounds, expiry bounds + tip cap, no reference script, single non-ADA asset with amount match, ≥1 order, ADA ≥ batcher fee.
   - Config/allowance/grant discovery with the same guards as the vault, including the E30 `config_pinned_ok` check (`placement_pinned_config_required`).

### Off-chain (when wired — see ROADMAP in SPEC §14)
- SDK: datum types + CBOR encoder (standard Plutus Data; OQ-2 gate), offline limit validation, Minswap order builder + formula, provider layer (Koios-keyless/Demeter/Yaci).
- CLI/MCP/signer: key separation, in-bounds re-validation before signing, no owner-key paths.

## Explicitly OUT of Slice-1 scope

- Order cancellation (Slice-2 / PV-201: withdraw handler, `Cancel` rules, pause interaction).
- LP positions & tagged claims (Slice-3 / PV-301–303; `AgentClaim` separate-tx rule).
- Allowance/vault TOKEN minting (E23/E25 fix lands Slice-3).
- Lending adapters (gate: live preprod + verified script-compatible redemption), CDPs (excluded — liquidation risk, SPEC N3).
- Sliding windows, idempotency rings, sharded allowances (PV-803/804/805).
- x402 session/micropayment mode (PV-901).
- Dijkstra/PlutusV4 (testnet-only until 2027; hooks documented in SPEC §6.5; redeemer wire-change noted).
- Mainnet deployment of ANY kind (hard gate: independent audit pass + budgets measured + attack replays).

## Evidence bundled with the code

- **Contracts: 88/88 green** (`aiken check`): 45 vault (rule matrix incl. every deny path + E30 attack regressions), 32 adapter (placement matrix incl. crash-on-malformed via `fail` test + config pin + **all-11-OrderStep-variant mirror round-trip**), 7 encoding-convention pins, **4 TS↔Aiken wire vectors** (generated; drift-guarded in CI).
- **TypeScript: 104/104 green** — sdk 73 (codec goldens vs Aiken vectors + CSL cross-checks, datum round-trips, limit matrix, builder/formula, jsonio round-trips, **codec fuzz/boundary/range tests**, **domain fuzz (clean-reject-or-stable property on the money decoders)**, **mocked-Koios provider tests**), cli 17 (exit codes + JSON contracts + input-validation regressions), mcp 8 (real-client handshake + validation regressions), signer 6 (key integrity + role validation).
- Gate tests: `datum_constr_indices` (constr-index assumptions), `order_datum_roundtrip` (mirror encode/decode), wire vectors (TS bytes decode through the generated on-chain deserializer to field-identical values — allowance, config, full order datum, redeemer).
- **Encoding ground truth** (docs/VERIFIED_API_FACTS.md): compact constr tags; Aiken Option inversion; **Bool = Constr(1/0,[]) — f4/f5 are never Plutus Data**; tuples-as-lists — all CSL-cross-verified.
- Blueprint: `plutus.json` (gitignored; `aiken build` reproduces; hashes recorded in VERIFIED_API_FACTS.md).
- Threat register with per-edge dispositions: `docs/THREAT_MODEL.md` (E1–E31 + OQ-1/2/3 gates).
- Example: `examples/dca-bot/plan-bot.mjs` runs the offline pipeline end-to-end (limits → formula → 100-byte order datum).

## Pending pre-audit measurements (blockers for mainnet, not for audit kickoff)

1. **OQ-2**: ✅ DONE 2026-12-19 — 451/486 real mainnet order datums decode field-identically + re-encode byte-identically (5 step variants, 2 canceller types, expiry Some/None, stake-credential receivers); 35 structurally foreign datums all fail closed. Re-run: `scripts/verify-minswap-real-datums.mjs`. Evidence: docs/VERIFIED_API_FACTS.md §OQ-2.
2. **OQ-3**: ✅ RESOLVED 2026-12-19 (authoritative sources — official developer portal + cardano-ledger Conway TxInfo.hs + IOG): Plutus V3 scripts see **POSIX milliseconds** (tx body carries slots; ledger converts). Parameters documented as ms across SDK/CLI/MCP. Devnet items downgraded to confirmation: empirical ms-conversion check (E2E). Minswap batcher expiry clock RESOLVED FROM SOURCE (their `utils.ak` ms arithmetic + validity-range-derived times) — see VERIFIED_API_FACTS §OQ-3. Evidence: docs/VERIFIED_API_FACTS.md §OQ-3.
3. **Budgets**: rule-function worst cases already measured offline (adapter 32.2% mem/15.9% cpu, vault 29.3% mem/14.5% cpu of the 16.5M/10B tx limits — inside the ≤60% target; docs/VERIFIED_API_FACTS.md §Execution budget). Still required on preprod: the FULL validator entry (deserialization + witness overhead) and exact placement-tx size (scripts alone are 69.4% of the 16,384 B limit; reference-input mitigation documented).
4. **Attack replays** on preprod for E1–E19 + E30 where applicable.
5. Devnet E2E (Yaci): vault lifecycle without Minswap (grant → spend → cap-deny → pause → revoke → sweep).

## Auditor entry points

- Start: `contracts/validators/vault.ak` (19 lines) → `contracts/lib/vault_logic.ak` (rules) → `contracts/lib/types.ak` (schema).
- Adapter: `contracts/validators/minswap_adapter.ak` → `contracts/lib/minswap_rules.ak` → `contracts/lib/minswap_types.ak`.
- Tests: `contracts/lib/vault_logic.test.ak`, `contracts/lib/minswap_rules.test.ak`.
- Cross-checks: SPEC.md §6/§18, RESEARCH.md §10 (Minswap wire facts), docs/THREAT_MODEL.md.