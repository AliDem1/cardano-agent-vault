# cardano-agent-vault — Specification & Build Plan

**Status:** PLANNING — no code yet. Created 2026-12-19.
**Project name: `cardano-agent-vault`** — official. Folder = repo = all docs. (Renamed from working title "policy-vault" on 2026-12-19.)
**Evidence base:** [RESEARCH.md](RESEARCH.md) (analysis, sourced + dated) · [RESOURCES.md](RESOURCES.md) (complete link log for the build).
**Companion tools (existing, public):** `cardano-tx-doctor` (transaction verdicts), `contention-lab` (devnet contention measurement). This spec reuses both.

---

## 1. What it is

**cardano-agent-vault** — on-chain, bounded-permission vaults that let AI agents (and teams) run DeFi strategies on Cardano **inside limits the ledger itself enforces**.

- The **owner** keeps the keys and a kill switch: creates a vault, funds it, grants each agent an *allowance* (caps, allowlists, expiry), can pause, revoke, or co-sign over-limit actions.
- The **agent** holds only a scoped allowance key. It checks its budget, builds transactions, and executes **within bounds**; everything outside bounds is rejected **by the validator, not by any server**.
- **Zero-server core.** Contracts on-chain; CLI + SDK + MCP run locally. A future hosted layer (Phase 3) may affect *liveness* (notifications, UI) but **never custody**.

**Positioning.** Complements, doesn't compete: Masumi (agent payments/identity/registry), x402 (payment transport), Gendo (consumer burner-wallet MVP; DeFi explicitly "roadmap, not a guarantee"), Beni (simple guardrails, dormant since Jul 2026). We ship what nobody has shipped: **bounded DeFi execution** (first adapter: Minswap V2 swaps) with **machine-checkable safety evidence** — contention-lab burst proofs and tx-doctor verdicts on every transaction.

**Attribution.** The on-chain design adopts verified findings from Gendo's published [DeFi spike](https://github.com/gendo-cash/gendo/blob/master/docs/DEFI_SPIKE.md) (protocol matrix, adapter architecture, Minswap order rules, 19 threat edges, preprod verification results, slice sequencing) and EVM standards practice (Turnkey default-deny, Alchemy ERC-6900 permission taxonomy, Cloudflare pool+virtual-wallet model, MoonPay approval modes, CoW signed-order conditions). Re-deriving published, verified research would waste ecosystem time — DRY applies to research too. Our differentiation: **shipped adapters, audit posture, verification edge, x402 integration, SDK/MCP-first DX**.

---

## 2. Problem & evidence (verified 2026-12-19)

1. **Official open space:** the Cardano developer portal still lists *"Agents that use DeFi under bounded key permissions"* (§2.20) and *"Smart accounts with spending policies"* (§2.15 — the teams/DAOs market for the same primitive), per AlphaGrowth's Sept 2026 ecosystem audit.
2. **Funding channel live:** Cardano PRIME (120M ADA, AlphaGrowth, rolling RFPs) includes *"Agentic infrastructure"* as a category; KPI target $1 grant → $50 sustained TVL.
3. **No shipped competition:** Gendo = preprod AP-only MVP, unaudited, DeFi unshipped, ~7 weeks quiet, pivoting consumer; Beni = guardrails only, dormant since 2026-07-19; Masumi = payments/escrow, not DeFi limits.
4. **Category validated elsewhere:** Coinbase, Cloudflare, Turnkey, Alchemy, MetaMask, Circle, Safe, Kite, Openfort all ship policy-enforced agent wallets in 2026; prompt-injection losses are real (~$174K, May 2026); on-chain enforcement is the only externally auditable cluster.
5. **Honest demand caveat:** Cardano agent activity is near-zero by Intersect's own measurement (Masumi ~9 tx/day, mostly affiliated wallets; 1:60,000 vs x402 daily) and agent-payment volumes are falling on EVM chains too. This is a **narrative-timing + funding bet with a portfolio floor** — the PRIME RFP submission (Phase 0) is the cheapest demand test, and the primitive doubles as the §2.15 teams/DAO market regardless of how the agent wave resolves.

---

## 3. Goals & non-goals (KISS)

**Goals**
- G1. On-chain-enforced bounds: caps, allowlists, expiry, fee cap, kill switch — no trusted server in the enforcement path.
- G2. Ship one real DeFi action end-to-end: **Minswap V2 swaps within grants** (place-only first).
- G3. Agent-ready surfaces: MCP server (stdio), TS SDK, owner CLI — all with stable JSON contracts and exit codes.
- G4. Machine-checkable verification: burst tests (contention-lab), per-tx verdicts (tx-doctor), measured budgets, CI against Minswap's own validator.
- G5. Audit-ready from day one: threat register with a test-or-reason entry per edge, audit-scope diff per slice, hard gate — **no mainnet funds before an independent audit**.
- G6. x402-compatible funding story: a vault-funded agent can pay for HTTP APIs through the CF facilitator.

**Non-goals (MVP + named slices)**
- N1. No custody of owner keys; no server required for the core.
- N2. No "generic DeFi" path — **explicit per-protocol adapter allowlist only** (a generic path locks funds in protocols that can't return them, e.g. WingRiders).
- N3. No CDPs — collateral can be seized by oracle moves with no tx from the agent (excluded on analysis; revisit only if a protocol is script-owner-capable AND live on preprod AND currently audited, and even then owner-co-signed).
- N4. No lending until the written gate: **live preprod deployment + verified script-compatible redemption**; no self-deployed protocols.
- N5. No micropayment channels / session mode (Phase 3+; x402 min-ADA economics make sub-$1 payments impractical on L1 today).
- N6. No hosted UI until the core is audited (Phase 3 option; liveness-only).
- N7. No TEE, MPC, or key-sharding products — out of scope; the chain is the enforcement layer.

---

## 4. Personas & user stories

| Persona | Story | Acceptance surface |
|---|---|---|
| **Owner** (human or team, m-of-n) | "I fund a vault, give my DCA agent $50/day on allowlisted pools, and can pause or revoke instantly." | CLI: create/fund/grant/pause/revoke/sweep |
| **Agent operator** | "I run a signer daemon that holds only the agent key; the agent never sees owner keys." | signer daemon + MCP wiring docs |
| **Agent** (Claude/Cursor/LM Studio/custom) | "I check my budget, propose a swap, execute it if in-bounds, and request escalation if not." | MCP tools: get_budget / check_limits / propose_swap / execute_in_bounds / request_escalation / get_status |
| **Integrator** (dApp dev) | "I build a vault-funded agent with the SDK and let it pay for APIs over x402." | SDK + x402 example |
| **Auditor** | "I get a threat register where every edge maps to a test or a written reason, measured budgets, and reproducible preprod attacks." | docs/ + reports/ + CI |

---

## 5. Architecture overview

```
owner (CLI / wallet)          agent (AI runtime)
   │  create/fund/grant/pause      │  MCP (stdio, local)
   ▼                               ▼
┌─────────────────────────────────────────────┐
│ sdk (TS): types · offline limit checks ·    │
│ order builder · local eval · provider layer │
└──────────────┬──────────────────────────────┘
               │ build+sign (agent key only, in-bounds)
               ▼
        Cardano ledger  ◄── vault core validator (Aiken, Plutus V3)
               │            ◄── adapter validator (Minswap V2, place-only)
               ▼
        Minswap V2 batcher ──► orders execute in bursts
               │
        proceeds/refunds ──► vault address (treasury; owner sweep)
```

**Repo layout** (mirrors contention-lab conventions):

```
cardano-agent-vault/
  contracts/      # Aiken: vault core + minswap adapter (+ later sundae adapter)
  sdk/            # TypeScript SDK (npm package)
  cli/            # owner CLI (npm package / bin)
  mcp/            # agent MCP server (stdio)
  signer/         # agent-key signer daemon (local process; key never enters model context)
  examples/       # runnable recipes: DCA bot, x402-funded agent
  test/           # unit/property/mutation + CI validation harness
  docs/           # THREAT_MODEL.md, AUDIT_SCOPE.md, VERIFIED_API_FACTS.md, RFP outline
  reports/        # measured budgets, burst-test outputs
```

**Core invariants** (adopted from Gendo's verified spike; restated as hard rules):
- I1. **The vault owns every position the agent opens.** The agent key never owns anything except its own fee/collateral UTxOs.
- I2. **Outflow = allowance input − continuing output, exact, per asset.** One input (the allowance UTxO); no mint, withdrawals, certificates, votes, proposals, or treasury donations on the agent path.
- I3. **Turnover budget:** proceeds and refunds never restore headroom. (A $50/day cap means $50 of *outflow* per window, not $50 of *remaining balance*.)
- I4. **Claim and spend are separate transactions** (keeps I2 exact; a claim-plus-payment tx must fail).
- I5. **Vault address is stable** across config changes and owner rotation.
- I6. **Fail closed:** unknown datum shapes, unpinned script hashes, paused state → reject.
- I7. **The server (if any) affects liveness, never custody.**

---

## 6. On-chain design

### 6.1 Vault core (Aiken, Plutus V3, ~400-line target)

**Datums**
- `ConfigDatum` (vault-level, owner-managed): owner threshold (m-of-n pub-key hashes), `adapters: List<{adapterScriptHash, orderScriptHash}>` (pinned — protocol upgrades fail closed until owners re-pin), pause flag, global fee/limit parameters, adapter stake-credential registration state.
- `AllowanceDatum` (per-agent, the single spend input): agent key hash, per-asset `tx_cap`, `window_cap` + window start/end, `max_fee`, expiry (slot), payee/destination refs, `defi: List<AdapterGrant>` (allowed pools/assets, allowed steps, per-grant fee cap, max order TTL), LP-cap refs (Slice 3).
- Both validated **deny-by-default on every spend**: every field checked; empty allowlists, out-of-range caps, negative spent, bad expiry, wrong agent key, unparseable datum → reject.

**Validator paths**
| Path | Who | What |
|---|---|---|
| `AgentSpend` | agent key (in-bounds) | autonomous spend within caps/allowlists; order destinations accepted **only** when the matching adapter withdrawal is present |
| `CoSignedSpend` | agent key + owner threshold | over-limit actions; slice 1 refuses script (order) destinations |
| `OwnerManage` | owner threshold | sweep vault UTxOs (treasury), config changes, pause/resume, revoke allowances, adapter registration |
| adapter `publish` | owner threshold | stake-credential registration for withdraw-zero (adapter holds no funds; deregistration owner-only) |

**Budgets (measured, not guessed):** reference point from Gendo's spike: core worst case 35% mem / 20% cpu at max sizes; adapter adds +2–5%; combined target **≤60% of tx limits**. We measure on preprod per slice (feature PV-705).

### 6.2 Adapter architecture (DRY: core stays protocol-agnostic)

- One **small, separately audited validator per protocol**, invoked via withdraw-zero ("forwarding check"). A protocol bug is contained in one adapter; adapters are versioned and revoked independently.
- Adapter reads the allowance (single vault input) + its grant, validates **every** output to its protocol's script one by one.
- **Adapter eligibility gate** (all required): (a) script can be owner/canceller; (b) live preprod deployment; (c) public validator source or verified compiled artifact; (d) actively maintained.
  - Verified excluded (Gendo's matrix, re-checked during build): WingRiders V2, Splash, Indigo v2 (no script ownership); Liqwid v2 (closed source); Lenfi v1 (stale, Plutus V2); FluidTokens v4 (P2P, not deposit yield); **all CDPs** (liquidation risk, N3).
  - Candidate second adapter: **SundaeSwap V3** (`MultisigScript.Script(hash)` withdraw-zero path — verify during build). Lending only when the N4 gate is met.

### 6.3 First adapter: Minswap V2 (place-only, Slice 1)

Per order output, the adapter validates (full rule set from the verified spike, re-verified against `minswap-dex-v2@v2.0.0` during build):
1. Inline datum decoded with the protocol's **exact** `OrderDatum` schema (Aiken encodes tuples as **lists** — the mis-encoded `expiry_setting_opt` class **permanently locks funds**; CI must test every order shape against Minswap's own validator before submission).
2. `canceller = OAMWithdrawScript(adapter)` — **never** `OAMSpendScript(vault)` (unconstrained cancel would let any tx route the order's funds anywhere).
3. `success_receiver` and `refund_receiver` = vault canonical address (slice 1: `EODNoDatum`; tagged datum arrives Slice 3).
4. `step` ∈ grant allowlist — slice 1 allows **only `SwapExactIn{killable: true}`**; `Donation`, `PartialSwap`, multi-routing, other-owner steps refused.
5. `lp_asset` (pool) ∈ grant's pool allowlist.
6. `max_batcher_fee` ≤ grant cap (and counted in outflow).
7. `expiry_setting_opt = Some(t, tip)` with `t ≤ tx upper bound + max_order_ttl` and `tip ≤` a small bound — expiry required; killable required.
8. No reference script on the order output; no extra tokens beyond swap input + fees.

**Slice 2 — cancellation:** adapter `Cancel` redeemer; allowance UTxO as reference input (identified by its vault token); signed by that allowance's agent **or** the owner threshold; every cancelled order's full value → vault canonical address minus at most the fee paid from the canceller's own key UTxO; no vault UTxO spent; pause blocks agent cancels, owners can always cancel; expired orders refund via Minswap's `CancelExpiredOrderByAnyone` (nothing to build).

**Where things live (slice 1):** in-flight order → Minswap order script (canceller = adapter); swap proceeds/refunds → vault address as **treasury** (owner-sweep only via `OwnerManage`; the agent cannot claim untagged UTxOs); LP tokens/receipts (Slice 3) → inside the allowance UTxO as capped assets, reclaimed on revocation.

**Verified technical facts (deep dive 2026-12-19 — full schema, rules, formulas, deployment refs in RESEARCH.md §10):**
- Architecture: users place **Orders** (UTxOs at the order address carrying an `OrderDatum`); **whitelisted batchers** (license token = fixed policy constant + POSIX-timestamp name) batch-execute orders into pools; batching is permissioned via the `GlobalSetting` whitelist; FIFO order enforced through redeemer `input_indexes`.
- `OrderDatum` fields: `canceller` (an `OrderAuthorizationMethod`), `refund_receiver` + `refund_receiver_datum`, `success_receiver` + `success_receiver_datum`, `lp_asset`, `step` (11 variants), `max_batcher_fee`, `expiry_setting_opt: Option<(Int,Int)>` — **Aiken encodes tuples as lists**; a mis-encoded expiry permanently locks funds (Gendo's preprod finding, ~18 tADA stuck). CI-vs-protocol-validator is therefore a hard gate (PV-104).
- Slice-1 step: **`SwapExactIn{a_to_b_direction, swap_amount_option, minimum_receive, killable}`** only. Slice 3 adds Deposit/Withdraw/ZapOut (+WithdrawImbalance). Refused: Donation, PartialSwap, SwapMultiRouting.
- Cancellation: `CancelOrderByOwner` checks the `canceller` OAM — for `OAMWithdrawScript` a withdrawal from the adapter's stake credential must be present in the tx; `CancelExpiredOrderByAnyone` requires the Expired-Order-Cancellation validator in withdrawals, tip ≤ max tip, remaining tokens returned to sender.
- Fee model: pool base fee 0.05%–20% (numerator per side) + fee sharing 16.66%–50% of it + optional dynamic/volatility fee + per-order `max_batcher_fee` (batcher may take ≤ that) + expiry-cancel tip. Order UTxO value must carry `batcher_fee` + extra ADA to cover outputs — **min-ADA rule E20 applies here**.
- "If sender is a script address, the output has to attach the defined datum" — the vault IS a script: order-creation txs from the vault must attach correct datum shapes.
- Audited by Certik + Anastasia Labs (`audit-report/` in repo). Built with Aiken v1.0.24-alpha (old — we build with current Aiken 1.1.x against the same schema). GPL-3.0.
- Mainnet + preprod deployment refs (script hashes, addresses, reference inputs, example txs) recorded in RESEARCH.md §10 and RESOURCES.md.

### 6.4 Threat-edge register (one test or one written reason per edge)

Edges 1–19 adopted from the verified Gendo spike (attacker-named receivers · unconstrained cancel · fake pool · sandwich/`minimum_receive`≈0 bounded by caps, oracle floor deferred · inflated batcher fee · missing expiry / never-killable · disallowed steps · datum-by-hash / reference script · proceeds-as-treasury · cross-allowance claims · adapter stake-credential griefing · adapter swap/upgrade · protocol-upgrade hash mismatch fails closed · cross-agent cancel griefing · in-flight orders at pause/revoke · multi-order double satisfaction · V2-script-alongside-V3 under PV11 · batcher censorship (availability, bounded by expiry) · malformed-datum fund lock).

**Our additions:**
- E20. **min-ADA handling** on order/proceeds/allowance UTxOs — use tx-doctor's calibrated CIP-55 formula (660-output mainnet verification); a below-min output must fail the build offline, not on-chain only.
- E21. **Devnet/mainnet divergence** — burst tests on Yaci (deterministic) *and* preprod (real batchers); reports state which environment produced which numbers.
- E22. **MCP tool-poisoning** — tool results are data, not instructions; the MCP server never auto-executes anything returned by a tool call; `execute_in_bounds` re-validates limits locally before signing.
- E23. **Allowance-datum forgery via planted UTxO** — adopt Beni's thread-token idea (one-shot NFT minted at allowance creation) or an equivalent anti-planting check.
- E24. **Window-boundary bursts** (2× spend at window start) — documented limitation for MVP; sliding-window fix in Phase 2 (PV-803).

### 6.5 Dijkstra-era integration (verified 2026-12-19 — full detail in RESEARCH.md §11)

- Pin to **Conway** for MVP (single-source taxonomy module, tx-doctor pattern). **Aiken lists PlutusV4 support on its current roadmap** (in progress); re-check Mesh/Scalus at build time; re-validate on **DijkstraNet**.
- **CIP-112 guard scripts** (Proposed, upd. 2026-06-04): a script purpose that executes without spending/minting/withdrawing; `guards` tx field; `txInfoObservations` in context; native scripts can assert a guard ran. Future use: tx-level policy checks replacing/augmenting our withdraw-zero adapter invocation → **PV-906**.
- **CIP-118 nested transactions** (Proposed, upd. 2026-10-13): unbalanced sub-txs batched under a balanced top-level; `requiredTopLevelGuards` lets a sub-tx express intent; sub-tx/guard features are PlutusV4-only. Future use: **Babel fees** (agents pay fees in stablecoins — no ADA needed for gas), **vault fee sponsorship**, atomic multi-step strategies → **PV-905**.
- **CIP-159 account addresses** (Proposed, upd. 2026-12-15): Phase 1 (Dijkstra) = ADA direct deposits, **account balance intervals** (cheap phase-1 checks — "valid only if account balance < X"), partial withdrawals (V4-only or isolated in sub-txs), and the **zero-withdrawal fix for v1–v3 scripts** (anti dust-griefing; PR #1367 merged 2026-12-15). Phase 2 = multi-asset, multi-asset treasury, L2 reserves. Future use: interval-based caps, account-shaped treasury → **PV-907**. **Action:** the documented v1–v3 zero-withdrawal semantics change means our withdraw-zero adapter MUST be re-verified when Dijkstra lands.
- **CIP-167 isValid removal** (Proposed, upd. 2026-09-15): standalone tx CBOR drops the `isValid` bool (in-block flag becomes a trailing element per CIP-176); legacy form decodes only with `true` during transition. **Action:** SDK serializer handles both encodings across the era boundary.
- **PlutusV4 redeemer wire change (critical for the SDK):** the old array form of redeemers is gone — a Conway-era encoder writing redeemers as arrays produces txs **Dijkstra rejects even without any V4 script**. MVP pins to Conway; the SDK's serializer gets an era switch before Dijkstra mainnet.
- **CIP-164 Linear Leios** (Proposed, upd. 2026-12-08): Endorser Blocks add capacity; tx diffusion and the FIFO mempool are unchanged; `maxTxSize` unchanged. Contention mechanics (contention-lab's domain) hold until CIP-0183 fee priority is adopted.
- **CIP-0113 programmable tokens** (LIVE on mainnet since 2026-10-07, no hard fork — native tokens + stake credentials + withdraw-zero): ledger-enforced transfer rules (allow/deny lists, limits, freeze/seize) via withdraw-zero logic scripts. Interop: (a) allowance/vault tokens could themselves be CIP-0113 programmable (transfer-restricted allowances), (b) adapters must not assume counterparty tokens are unrestricted → **PV-908**. Shares the withdraw-zero pattern with our adapters — track the CIP-159 interaction.
- **Hydra** (L2 state channels): Masumi moved agent payments mainnet→Hydra (Nov 2026). High-frequency agent strategies could eventually settle on Hydra heads; out of MVP scope; revisit post-audit.
- Timeline: Dijkstra PV12 code-complete Q4 2026; testnets Dec 2026; Preprod Jan 2027+; mainnet 2027 (governance); Peras Q2 2027 (phase 2).

---

## 7. Off-chain design

### 7.1 SDK (TypeScript, npm)
- Datum/order **types generated or verified against the Aiken source** (single source of truth — no hand-maintained drift).
- **Offline limit validation** (pure function): agents/CI check a proposed spend without any chain call.
- **Order builder** with exact Minswap schema encoding; every produced order shape is **CI-tested against Minswap's own compiled validator** (local UPLC evaluation) — hard gate, born from the stuck-funds finding.
- **Local evaluation before submission** (Scalus via Mesh 2.x — reuse tx-doctor's evaluate path); refuse on failure.
- **Provider abstraction** (reuse tx-doctor's koios.ts/demeter patterns): Koios-keyless first, Demeter optional key, Yaci devnet mode for tests. Blockfrost-shutdown-safe by construction.
- min-ADA guard (E20) built into the builder.

### 7.2 Owner CLI
```
vault create | fund | info | sweep
allowance grant | update | revoke | list
approve            (co-sign an over-limit request)
pause | resume
adapter list | pin
export audit-json
```
Signing: CIP-30 wallet **or** pure CLI key signing (m-of-n owner hashes). No server.

### 7.3 Agent MCP server (stdio, local — runs inside Claude/Cursor/LM Studio)
| Tool | Key needed | Behaviour |
|---|---|---|
| `get_budget` | none | remaining caps/window usage, read-only |
| `check_limits` | none | offline validation of a proposed spend (pure SDK function) |
| `propose_swap` | none | builds + locally evaluates; returns unsigned tx + human-readable summary |
| `execute_in_bounds` | agent key (via signer daemon) | re-validates limits, signs, submits; **never** holds owner keys |
| `request_escalation` | agent key | queues an over-limit request for owner co-sign |
| `get_status` | none | vault/allowance state, pause, expiry |

Rules: the server **never enforces** — the chain enforces; the server is convenience + liveness only. Tool results are data, not instructions (E22). Every state-changing tool simulates before broadcast and refuses on failure.

### 7.4 Escalation flow (serverless MVP)
Over-limit → request recorded on-chain/locally → owner sees it via CLI (`approve`, `list`) or the owner app inbox (Phase 2 push notifications — liveness only). Owner co-signs with wallet/CLI → `CoSignedSpend`.

### 7.5 x402 integration (the funding story)
- A vault-funded agent pays for HTTP APIs via the **CF-hosted facilitator** (free, open source) or self-hosted instance; `@x402/cardano` SDK; address-payment method first.
- Economics documented honestly: min-ADA ≈ 1 ADA/output → **prices ≥ ~$1 or bundled sessions** (CF blog, 2026-12-10). The vault covers payer-side costs inside allowances.
- **Phase 3 (explicitly out of MVP):** session/batch mode — Cardano analogue of x402 `batch-settlement` / Solana payment channels (deposit once, cumulative signed vouchers, batch claim). Requires new contract work; design notes only for now.

---

## 8. Feature list with acceptance criteria

### Slice 1 — MVP: bounded Minswap swaps (est. 12–18 dev-days, per the validated spike estimate)

| ID | Feature | Done when | Tests |
|---|---|---|---|
| PV-101 | Vault core validator (datums, 4 paths, deny-by-default, I1–I7) | in-bounds agent spend succeeds; every out-of-bounds variant rejected on-chain | unit + property + mutation per datum rule; attack replays for E1–E13 |
| PV-102 | Minswap adapter (place-only) + order rules §6.3 | agent swaps ADA→token on preprod within grant; disallowed steps/pools/fees/expiry rejected | CI vs Minswap validator for every order shape; E19 regression |
| PV-103 | Owner CLI (create/fund/grant/pause/revoke/sweep/approve) | full owner lifecycle scripted end-to-end on preprod; revoke returns everything (I1) | fresh-clone walkthrough; determinism |
| PV-104 | TS SDK (types, offline checks, order builder, local eval, provider layer) | builder output passes Minswap-validator CI; offline check rejects over-cap proposals without chain calls | unit; provider fallback matrix (Koios/Demeter/Yaci) |
| PV-105 | Budget measurement | core+adapter worst case ≤60% of tx limits, measured on preprod | reports/ artifact + audit-scope diff |
| PV-106 | Agent MCP server (6 tools, signer daemon) | an MCP client (Claude/Cursor) completes a DCA recipe unattended; over-limit → escalation | protocol-level test (real client, not mock — Beni's standard); E22 poisoning tests |
| PV-107 | contention-lab burst integration | N=10 agents burst at one vault: caps hold, exactly in-bounds txs included, report committed | CI gate in reports/ |
| PV-108 | tx-doctor verdict integration | every demo/test tx gets a doctor verdict; findings gate CI | JSON contract check |
| PV-109 | Docs: README, THREAT_MODEL, AUDIT_SCOPE, VERIFIED_API_FACTS, AGENTS.md, examples/DCA recipe | fresh-clone user pass of every documented command | checklist |

**Slice-1 demo (the money shot):** an agent swaps ADA→token within caps on preprod; proceeds land as vault treasury; owners sweep; a rogue attempt over cap is rejected by the ledger; the burst test and doctor verdicts are reproducible from a fresh clone.

### Slice 2 — cancellation & treasury orders (est. 6–8 days)

| ID | Feature | Done when |
|---|---|---|
| PV-201 | Adapter `Cancel` (agent or owners; reference-input allowance; value→vault minus own-key fee; pause semantics) | agent cancels in-flight; owners cancel after revoke; E2/E14/E15 replayed on preprod |
| PV-202 | Treasury-funded orders (owner-threshold, owner-only cancel) | owners place + cancel a treasury order |
| PV-203 | Expired-order refund path exercised | expired order refunds to vault via Minswap's anyone-can-cancel |

### Slice 3 — LP positions (est. 10–14 days; **gate:** confirm preprod batcher emits inline-datum outputs from a hash)

| ID | Feature | Done when |
|---|---|---|
| PV-301 | LP deposit/withdraw/zap-out steps + proceeds tagging | LP tokens live in allowance as capped assets; revocation reclaims them |
| PV-302 | `AgentClaim` as a **separate tx that pays nothing out**; claim requires own-allowance tag; absorbed assets ⊆ own caps | claim-plus-payment tx **fails**; forged tag can only donate (E9/E10 tests) |
| PV-303 | LP caps expressible in underlying asset, else owner co-sign | non-expressible cap → co-sign path enforced |

### Phase 2 — hardening & scale (scoped per feature, post-audit)

| ID | Feature | Notes |
|---|---|---|
| PV-801 | Second adapter (Sundae V3 candidate) | only if eligibility gate passes; verify script-owner path during build |
| PV-802 | Lending adapter | only when N4 gate met (live preprod + verified script-compatible redemption) |
| PV-803 | Sliding window (fixes E24 2× burst) | replaces fixed window in datum |
| PV-804 | On-chain idempotency (bounded ring of recent intent hashes) | prevents double-pay on retries |
| PV-805 | Sharded sub-allowances | lifts one-spend-per-block (~20s) ceiling for high-throughput strategies |
| PV-806 | Push escalation (webhook/email/inbox) | liveness-only; custody invariant I7 holds |
| PV-807 | Masumi identity/registry integration (optional) | agent DID + decision logging alongside allowances |

### Phase 3 — options (each needs its own decision gate)

| ID | Feature | Notes |
|---|---|---|
| PV-901 | x402 session/batch mode (micropayments) | Cardano analogue of batch-settlement channels; solves the min-ADA blocker |
| PV-902 | Hosted owner UI | liveness-only; never custody; post-audit |
| PV-903 | Guard-script integration (CIP-112) | evaluate tx-level policy hooks once Dijkstra is live |
| PV-904 | ERC-4626-style vault-standard contribution | if the vault primitive proves out, propose an eUTxO vault standard (PRIME "vault standard" category) |
| PV-905 | Babel-fee + sponsorship integration (CIP-118) | agents pay fees in stablecoins; vault sponsors agent tx fees — post-Dijkstra |
| PV-906 | Guard-script policy hooks (CIP-112) | replace/augment withdraw-zero adapter invocation once live |
| PV-907 | Account-address treasury + balance-interval caps (CIP-159) | cheaper phase-1 caps; multi-asset treasury in CIP phase 2 |
| PV-908 | CIP-0113 programmable-token interop | transfer-restricted allowance tokens; adapter rules for compliant pools |

---

## 9. Verification & test plan (the differentiator)

1. **Unit + property + mutation** tests for every datum rule, order check, and threat edge (E1–E24): each edge maps to a test **or** a written out-of-scope reason — no silent gaps.
2. **CI against the protocol's own validator:** every SDK order shape evaluated against Minswap's compiled script (local UPLC evaluation) before submission — hard gate (E19).
3. **Budgets measured on preprod per slice** + audit-scope diff (PV-105); numbers committed to `reports/`.
4. **contention-lab burst demo** (PV-107): N agents racing one vault → caps hold; report + gate mode in CI.
5. **tx-doctor verdicts** (PV-108) on every demo/test tx; findings gate CI.
6. **Attack replays on preprod** for all applicable edges; environment stated per report (E21).
7. **Fresh-clone user pass** of every documented command (existing project convention).
8. **Determinism + fuzz/hostile inputs** (tx-doctor stress pattern: truncated CBOR, junk, cross-network, bad lengths).
9. **MCP protocol-level tests** with a real client (not mocks) — the standard Beni set in its commit history.

---

## 10. Security & audit posture

- `docs/THREAT_MODEL.md` from day one; **independent audit is a hard gate before any mainnet value** (Gendo's own warning adopted: *"Don't put mainnet value behind it"* applies to us too until we're audited).
- Audit scope per slice (core diff + each adapter); adapters are trusted code → audit per adapter; pinned script hashes fail closed on protocol upgrades.
- Deny-by-default everywhere; no admin key beyond the owner threshold; the signer daemon holds only the agent key; key material never enters model context or logs.
- `SECURITY.md` + responsible-disclosure path; `AGENTS.md` operating guide (existing convention).

---

## 11. Distribution & discoverability (existing playbook)

- MIT; README/SPEC/CONTRIBUTING/SECURITY/AGENTS.md; runnable `examples/`.
- npm packages: `cardano-agent-vault` **verified available** on registry.npmjs.org (404, 2026-12-19); GitHub search clean; `cardano-tx-doctor` precedent for scope/publishing.
- Submit to developers.cardano.org **Builder Tools**; **Cardano Dev Skills** submission; cross-links from Mesh/Yaci/Masumi docs; dev.to/Reddit launch post.
- Agent-ready everywhere: `--json`, stable exit codes (0 pass / 1 findings / 2 error), keyword-rich descriptions (the discoverability pattern the other two repos use).

---

## 12. Funding path

1. **PRIME RFP (primary, Phase 0):** category *agentic infrastructure*; rolling; no published per-proposal cap; requires technical scope, KPIs, milestones, **audit plan**, and *verifiably new* activity. Our KPI framing: agent-initiated DeFi volume held inside bounded vaults + open-source, audit-ready reference implementation. The RFP doubles as the demand test (RESEARCH §6).
2. **Treasury withdrawal (alternative):** open anytime; 100K ADA deposit (refunded), 67% DRep + Constitutional Committee approval — hard for a new solo project; PRIME first.
3. **Hackathons** (Origins-style, DX events) for early visibility.
4. **Orion Fund** ($80M VC, 31 investments in 2026) only if this grows into a company.
5. **Intersect maintainer programs:** wound down Dec 2026 — not a path.

---

## 13. Risks & open questions

| Risk | Mitigation |
|---|---|
| Gendo refocuses and ships slice 1 (their estimate: 12–18 days) | Phase-0 RFP first; differentiate on verification edge + x402 + audit posture; move fast on Slice 1 |
| Masumi adds DeFi adapters (funding + distribution) | position as complementary layer (their escrow/identity + our bounds); PV-807 integration path; possible collaboration |
| Demand doesn't materialize (Intersect data: near-zero today) | honest framing (RESEARCH §6): portfolio + ecosystem impact + funded-RFP upside; §2.15 teams/DAO market as fallback |
| Audit cost (unbudgeted so far) | tight slices; audit-per-adapter scoping; PRIME may cover; audit gate before mainnet |
| min-ADA economics limit small trades | target ≥$10 trade sizes; document; PV-901 sessions later |
| Minswap preprod batchers sporadic | expiry + anyone-can-refund bounds stuck funds (verified caveat); burst tests on Yaci for determinism |
| npm package-name availability | **Resolved 2026-12-19:** `cardano-agent-vault` → registry.npmjs.org 404 (available); GitHub search clean |
| Open: contribute order rules upstream (Minswap docs / Gendo) vs keep separate | decide after Slice 1; contribution = free credibility |
| Open: Sundae V3 as second adapter | verify script-owner path during Slice 2 |

---

## 14. Roadmap & sequencing

| Phase | Scope | Estimate | Gate |
|---|---|---|---|
| **0** | This spec + PRIME RFP draft (npm name verified 2026-12-19) | 2–3 days | RFP submitted = demand test |
| **1** | MVP: PV-101…109 (Minswap place-only + full surfaces + verification rig) | 12–18 days | preprod demo + budgets + fresh-clone pass |
| **2** | PV-201…203 (cancel, treasury orders) | 6–8 days | E2/E14/E15 replays |
| **3** | PV-301…303 (LP, claims) | 10–14 days | inline-datum gate |
| **Audit** | independent audit of core + adapter | external | **hard gate: no mainnet value before pass** |
| **Phase 2+** | PV-801…807, then PV-901…904 | scoped per feature | each has its own gate |

Estimates inherit Gendo's review-doubled slice estimates (their protocol research is verified); our SDK/CLI/MCP surfaces reuse existing patterns, so off-chain effort should land at or below those numbers — to be confirmed by actuals in Slice 1.

---

## 15. KISS / DRY principles (explicit)

- **KISS:** one adapter first; no server; no UI in MVP; core stays ~400 lines; deny-by-default beats clever allowlists; one input per agent spend; claim ≠ spend.
- **DRY:** reuse tx-doctor (provider layer, verdicts, min-ADA), contention-lab (devnet harness, Aiken fixtures, CI), aiken-design-patterns (don't rebuild indexer/linked-list primitives), Mesh 2.x + Scalus (don't hand-roll ledger rules), Minswap's own validator in CI (don't hand-roll order semantics), CF's x402 facilitator (don't rebuild a facilitator), Gendo's verified spike (don't re-derive published research).
- **Single source of truth:** datums defined once in Aiken, TS types verified against them; the threat register is one doc; the taxonomy pins to Conway.

---

## 16. Cardano agent feature requirements — what agents need, and where it stands

Synthesis of RESEARCH.md §12–13 (verified 2026-12-19). **Exists** = shipped today · **Chain** = arriving via Dijkstra/Peras · **Ours** = what cardano-agent-vault ships.

| # | Agent need | Status | Evidence |
|---|---|---|---|
| 1 | Pay for HTTP APIs / get paid | **Exists** — x402 Cardano scheme (`@x402/cardano` TS+Python; CF hosted facilitator, open-source Java, 3 transfer methods: default / masumi escrow / script lock). Caveats: facilitator has not run on mainnet yet; min-ADA ⇒ ≥~$1 tickets or bundles | CF facilitator repo; CF blog 2026-12-10; portal /x402 |
| 2 | Escrowed agent-to-agent jobs | **Exists** — Masumi (MIP-003 escrow lifecycle, decision logging, registry, DID identity; payments moved to Hydra Nov 2026) | masumi.network/dev |
| 3 | Identity / reputation / discovery | **Exists** — Masumi registry; ERC-8004 is the EVM standard (identity + reputation + validation registries); Cardano analogue via Masumi; optional interop = PV-807 | ERC-8004; Masumi docs |
| 4 | **Safe bounded DeFi execution** | **MISSING — this is us.** No shipped project lets agents trade within on-chain-enforced limits (official open space §2.20) | RESEARCH §6–7 |
| 5 | Read chain state / query | **Exists** — Koios, Demeter, yaci-store, Dingo MCP (21 tools), Acropolis MCP, cardano.delivery webhooks+MCP, AlphaGrowth MCP (DeFi data) | portal Builder Tools |
| 6 | Diagnose failing txs | **Exists** — cardano-tx-doctor (ours), cardano-debug-mcp, Gastronomy | tx-doctor repo |
| 7 | Test on devnets / prove safety | **Partial** — Yaci DevKit, contention-lab (ours); vault-specific burst proofs = PV-107 | contention-lab |
| 8 | Fee abstraction (stablecoin fees) | **Chain** — CIP-118 Babel fees + DApp sponsorship (Dijkstra) → PV-905 | CIP-118 |
| 9 | Tx-level policy hooks (checks without spend) | **Chain** — CIP-112 guard scripts (Dijkstra scope) → PV-906 | CIP-112 |
| 10 | Micropayments / sessions | **Chain + Ours** — x402 batch-settlement live on EVM/Solana; Cardano analogue = PV-901 (the min-ADA workaround) | docs.x402.org; solana.com |
| 11 | Compliant-token trading (KYC/AML tokens) | **Chain (live)** — CIP-0113 programmable tokens on mainnet since 2026-10-07 → adapter interop = PV-908 | CF blog 2026-10-07 |
| 12 | High-throughput execution | **Chain** — Leios (capacity; FIFO unchanged), Peras (finality Q2 2027), Hydra (L2; Masumi already there) | CIP-164; roadmap |
| 13 | Governance participation | **Exists** — CIP-1694 + GovTool; agent use out of scope (non-goal N-list) | portal |
| 14 | Oracle prices for strategy guards | **Exists** — Charli3, Orcfax; adapter minimum-price floors deferred (Gendo §5) → revisit post-MVP | RESEARCH §7 |

**Positioning:** Cardano's agent stack already covers payments, identity, queries, and debugging. The missing row is **#4 — bounded DeFi execution — and that is exactly cardano-agent-vault's slot.** Dijkstra then strengthens it from the chain side (#8, #9, #11).

---

## 17. Toolchain & version pins (verified 2026-12-19 — "latest stable" decision)

**Mainnet-stable target: Plutus V3 on Conway** — the newest era live on Cardano mainnet. Dijkstra/PlutusV4 is testnet-only until 2027; V4 hooks are documented (§6.5) but **not** implemented. "Latest tech" here = latest *stable* + forward-compatible design, verified against current toolchain releases the same day.

| Tool | Pin | Verification note |
|---|---|---|
| Node | ≥ 22 (engines; local v22.19.0) | Node 20 EOL April 2026; CI runs 22 |
| Aiken | **1.1.24** (`@aiken-lang/aiken`, npm latest) | fixtures pin `compiler = "v1.1.24"`; stdlib v4.0.0 (migrated from v3.0.0 — wire-identical, see docs/VERIFIED_API_FACTS.md §stdlib v4 migration); local installer binary is 1.1.19 → **use the npm-global binary** |
| Mesh | 2.0.1 (`@meshsdk/core`, `core-cst`) | **verified limitation (contention-lab probe):** Mesh `Data` cannot express int/bytes constructor shapes → our int-heavy datums must NOT route through Mesh's `Data` type; encoding/submission path decided by probe (§18.4) |
| Scalus | 1.5.0 | local Plutus evaluation before submission (tx-doctor-proven) |
| @cardano-sdk/core | 0.47.1 | types/addressing (tx-doctor dep) |
| blakejs | 1.2.1 | BLAKE2b-224 key hashing (tx-doctor-proven; avoids native sodium) |
| @modelcontextprotocol/sdk | 1.32.3 | MCP server |
| commander | 15.1.0 | CLI |
| typescript | **7.1.2 — root + all workspaces unified (0.3.14)** | The 0.3.0 bump only touched the root devDependency (workspaces stayed ^5.5.0 → actual typechecks ran 5.9.3); now unified on npm-latest and full-suite-verified. TS 7 requires explicit `"types": ["node"]` in tsconfig.base.json — it does NOT auto-include @types |
| tsx / tests | tsx 4.23.16 · `node --import tsx --test` | sibling convention — **no vitest** |
| Minswap V2 | repo frozen at `c3293ad` (v2.0.0 official release, 2024-07-10) | verified 2026-12-19: no commits since — schema refs stable |

---

## 18. Datum & encoding contract (source of truth for the build)

### 18.1 Aiken types (field order = CBOR constr field order — never reorder)

```aiken
pub type AssetCap { policy_id: ByteArray, asset_name: ByteArray, cap: Int }
// ADA convention: policy_id = <<>>, asset_name = <<>> (empty unit = lovelace)

pub type AdapterRef { adapter_script: ByteArray, order_script: ByteArray }  // pinned 28-byte hashes

pub type ConfigDatum {
  owners: List<ByteArray>,      // pub-key hashes
  threshold: Int,               // m-of-n
  adapters: List<AdapterRef>,   // pinned — fail closed on mismatch (§6.3)
  paused: Bool,
}

pub type AdapterGrant {
  adapter_script: ByteArray,    // adapter script hash this grant applies to
  pools: List<AssetKey>,        // allowed lp_asset identities
  steps: List<Int>,             // allowed OrderStep discriminants (Slice-1: [0] = SwapExactIn)
  max_batcher_fee: Int,
  max_order_ttl: Int,           // slack beyond the tx upper bound for order expiry
  max_cancel_tip: Int,          // lovelace cap for expired-order cancellation tips
}

// Slice-1 implemented schema — contracts/lib/types.ak is authoritative.
// (The `token` field below was deferred to Slice-3 vault-minted allowance
// tokens — the E23/E30 provenance fix; see docs/THREAT_MODEL.md.)
pub type AllowanceDatum {
  agent: ByteArray,             // 28-byte pub-key hash
  vault_script: ByteArray,      // vault validator script hash
  tx_caps: List<AssetCap>,      // per-tx per-asset (incl. ADA entry)
  window_cap: List<AssetCap>,   // per-window per-asset; invariant tx_cap ≤ window_cap per asset
  window_start: Int,            // slot
  window_end: Int,              // slot — ONE fixed window, no rollover in MVP
  window_spent: List<AssetCap>, // accounting; monotonically increasing; self-updated on continuation
  max_fee: Int,                 // lovelace
  grants: List<AdapterGrant>,
  config_ref: (ByteArray, Int), // E30 pin: (tx_id, output_index) of the legit Config
                                 // UTxO — every config-reading path authenticates the
                                 // tx's reference input against this (threat E30)
}

pub type OwnerAction {
  Sweep
  UpdateConfig { config: ConfigDatum }
  SetPaused { paused: Bool }
  Revoke { token: ByteArray }
}

pub type VaultRedeemer {
  AgentSpend
  CoSignedSpend
  OwnerManage { action: OwnerAction }
}
```

**Single fixed window (KISS decision):** `window_start`/`window_end` serve as both the accounting window and the autonomous-validity period; no rollover in MVP (long-running agents get re-granted by the owner; auto-renewal is a future CoSigned path). This **eliminates the E24 boundary-burst class entirely**; sliding windows remain PV-803.

### 18.2 Path × witness × checks matrix (deny-by-default; any failed check → reject)

| Redeemer | Input datum | Required witnesses | Checks |
|---|---|---|---|
| `AgentSpend` | Allowance | agent key | **reference config identity == allowance `config_ref` pin (E30)** · not paused · slot ∈ [window_start, window_end] · **single input = this allowance** · exactly one continuation output (same agent; datum == computed expected state: identical caps/grants/agent/window/`config_ref`, `window_spent` = old + spent) · spent(asset) = input − vault-address outputs, per asset ≤ tx_cap · window_spent_new ≤ window_cap · ADA outflow has an ADA cap entry and fee ≤ max_fee (fee counted in spent) · order outputs only when a matching adapter withdrawal is present and a grant exists · no mint/withdraw/certs/votes/proposals/treasury-donations |
| `CoSignedSpend` | Allowance | agent key **and** owner threshold | everything AgentSpend enforces **except the caps** (that is the escalation path); Slice-1 refuses script/order destinations (treasury-funded orders = PV-202) |
| `OwnerManage` | Allowance (anchor — E30) | owner threshold | **exactly one allowance INPUT anchors the tx; the referenced config must match THAT allowance's `config_ref` pin (E30 — treasury-only owner txs fail closed until the Slice-3 beacon/token design)** · `Sweep`: outputs unrestricted (owner controls funds; treasury inputs ride along in the same tx) · `UpdateConfig`: new ConfigDatum validated (threshold ≥ 1, owners non-empty, distinct) + carried by an output · `SetPaused`: as named · `Revoke`: single input, no continuation (agent loses access; I1) |

`AgentSpend` always continues the allowance (no drain path) — draining is owner `Sweep`/`Revoke` only.

### 18.3 Serialization rules (Aiken ↔ CBOR ↔ TS)

- Enum/constructor → CBOR tag 121/122 `[alt_index, fields…]`; **tuples → CBOR arrays** (the stuck-funds lesson); `Option<T>` → None/Some constructor forms; Int → CBOR int; Bool → bool; List → array; ByteArray → bytes. Exact forms verified by probe + blueprint before encoding code is written.
- `OrderStep` discriminants (declaration order in `types.ak`, re-verified against Minswap's compiled blueprint at build time): SwapExactIn=0, StopLoss=1, OCO=2, SwapExactOut=3, Deposit=4, Withdraw=5, ZapOut=6, PartialSwap=7, WithdrawImbalance=8, SwapMultiRouting=9, Donation=10. Slice-1 adapter accepts discriminant 0 only, and additionally requires `killable == True` (SwapExactIn field index 3 per `types.ak`).
- Authority: the compiled **blueprint** (`plutus.json`) datum/redeemer schemas. TS types are schema-checked against the blueprint in CI — no hand drift.
- Golden vectors: every datum type gets ≥1 hand-computed CBOR-hex vector; TS encodings are cross-decoded via CSL/Scalus in tests (contention-lab probe pattern).

### 18.4 Submission-path decision (probe before coding)

Mesh 2.x's verified `Data` limitation (§17) rules out Mesh's high-level datum path for our int-heavy datums. The probe (results in `docs/VERIFIED_API_FACTS.md`) decides among: `@meshsdk/core-cst` (CSL `Datum`), `@cardano-sdk/core`, `@harmoniclabs/*`. The SDK builds on whichever is proven; nothing assumed.

---

## 19. Scale path & KPIs (the volume ambition, honestly framed)

"Billions in volume" is an outcome the ecosystem funds and measures — not a promise this repo makes. What the repo does: make bounded volume **safe and provable**.

- **Volume enablers (roadmap):** adapter breadth (PV-801 Sundae, PV-802 lending when gated) → more venues/strategies · PV-805 sharded allowances → per-agent throughput beyond one-spend-per-block · PV-905 Babel fees → no ADA-for-gas friction · Leios/Peras/Hydra → chain-level capacity (post-audit).
- **KPI measurement plan (RFP + `reports/`):** (1) on-chain volume routed inside bounded vaults — trackable via allowance tokens + tagged proceeds · (2) active allowances + cap utilization · (3) out-of-bounds rejection rate (the safety metric — the bounds *are* the product) · (4) contention-lab burst reports as load proof. PRIME alignment: $1 grant → $50 sustained TVL.
- **Honesty rule:** every public claim cites a measured artifact in `reports/`. No projected-volume claims anywhere in the repo or docs.