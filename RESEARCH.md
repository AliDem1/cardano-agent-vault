# cardano-agent-vault — Competitive & Ecosystem Research

**Status:** planning-phase research (no code written yet)
**Compiled:** 2026-12-19 · All facts verified same-day against primary sources unless marked *vendor claim*.
**Companion docs:** [SPEC.md](SPEC.md) — what we will build and why · [RESOURCES.md](RESOURCES.md) — complete link log for the build.

---

## 1. The analytical lens: custody model × enforcement location

The most rigorous public comparison of agent wallets (agenticfinancegraph.com, read 2026-09-04, corrected 2026-11-08) sorts every product by two questions:

- **Who can sign without asking?** *User key* (human/hardware) · *TEE* (provider enclave) · *Session key* (delegated, scoped, revocable) · *God-key* (raw private key in the agent runtime — a prompt injection then yields the whole balance).
- **What refuses a bad transaction?** *Chain module* (a contract refuses — auditable by anyone) · *Wallet API* (the provider's server refuses before signing — nobody outside can audit the cap) · *Prompt* (the model is asked nicely — **not a policy at all**).

Three clusters emerge:

| Cluster | Products | Property |
|---|---|---|
| Provider-held + API-side policy | Coinbase, Privy, Circle, Turnkey, Cloudflare, MoonPay, MetaMask, Finance District, Binance | Provisioning in minutes, gas abstracted, agent never sees a key. **Cost: the policy is a server you do not run.** |
| Self-custody + on-chain delegation | Safe modules, Alchemy Agent Wallets (ERC-6900) | **Policy is a contract anyone can read.** Cost: gas, EVM-only. "Delegation is not custody transfer" — the master key can always replace the code, so it must live outside the agent. |
| Human confirms | Ledger, MetaMask Guard Mode | Throughput bounded by a person, by design. |

**Our position:** the second cluster, translated to Cardano — pure on-chain enforcement, zero server, no TEE trust. The chain is the only component that cannot be "talked out of" its rules. (Gendo states the same principle for its server: *"that server can affect liveness, never custody."*)

Real-world stakes are documented: Ledger's Academy describes a **May 2026 case where an agent was manipulated into moving ~$174,000** — not a stolen key, a *persuaded* agent. The session policy, not the model, is the security boundary.

---

## 2. Leading-platform profiles (what the most-used chains ship)

### Coinbase — Agentic Wallets / AgentKit / CDP (launched 2026-02-11)
- Keys in Coinbase TEEs (Coinbase calls them non-custodial); optional chain module via CDP EIP-7702 delegation.
- Caps **per session and per transaction**, "enforced at the infrastructure layer before anything executes" (wallet-API label).
- Base-first; Solana via AgentKit; sponsored 7702 on Base/Arbitrum/Ethereum/Optimism/Polygon; USDC, gasless on Base; **native x402**; `npx awal` CLI; `npm create onchain-agent`.
- AgentKit open-source; wallet service closed. 50M+ transactions reported at launch (*vendor claim*).
- **Lesson:** caps-before-execution is the table stakes; but API-side caps are unauditable from outside → our on-chain answer.

### Turnkey — the most explicit policy language reviewed
- Signer hosted in AWS Nitro Enclaves; **JSON policies with `effect`, `consensus`, `condition`**, evaluated on every request; **most actions are denied unless a policy allows them** (default-deny).
- Conditions read the parsed transaction: recipient, contract, function selector, chain id, value. `consensus` adds a **human quorum**. Time-boxed sessions; operator lock.
- SDKs open; policy engine closed. Ethereum/Solana/Bitcoin/TRON parsed; signs any supported curve.
- **Lesson:** adopt default-deny semantics + a human-quorum path for high-value actions (maps to our `CoSignedSpend`).

### Alchemy — Agent Wallets / session keys (closest existing analogue to our allowance datum)
- Owner key stays with the user; agent gets a **session key**: EIP-7702 delegate → `wallet_createSession` → **one EIP-712 owner signature** → agent signs with the session key only.
- Enforced **on chain** by Modular Account v2 (**ERC-6900**: spend caps, allowlists, expiry). Open source, GPL-3.0.
- **Eight permission types:** `native-token-transfer`, `erc20-token-transfer`, `gas-limit`, `contract-access`, `account-functions`, `functions-on-all-contracts`, `functions-on-contract`, `root` — *"Never grant `root` to an agent; it is the master key under another name."*
- Sane first policy (their table): expiry 24h · session cap 500 USDC · per-tx cap 50 USDC · gas cap 3,000,000 · function allowlist 2 selectors · target allowlist 2 contracts · rate limit 10 tx/hour · asset allowlist USDC only.
- **Lesson:** the permission-type taxonomy is the direct EVM ancestor of our `AllowanceDatum` fields; **expiry is mandatory**; rate limits belong in the design.

### Safe — modules (the battle-tested on-chain pattern)
- Owner keys on a smart account; the agent holds a **module or role with scoped rights**; enforced by a chain module. Open source.
- Safe reported AI agents made **>50% of Safe transactions on Gnosis Chain in Sep–Oct 2023**, >4% of all txs there from Olas services (*vendor claim, dated — no newer primary figure*).
- **Lesson:** scoped roles + on-chain enforcement is the most proven trust model; the master key stays outside the agent.

### Cloudflare — Wallets / cloudflare.pay (announced 2026-08-04)
- **Account Wallet** (the human's central balance) + **Virtual Wallets assigned to agents**; spending cap, approved-merchant list, per-transaction maximum. Provider-held; closed.
- **Lesson:** the "corporate card" model — one pool, many bounded agent wallets — is exactly our vault + per-agent allowances shape.

### MetaMask — Agent Wallet
- Server wallet in TEE, or your own mnemonic signing locally. MetaMask's service evaluates policies; **threat scanning on every transaction**; simulation before broadcast.
- **Guard Mode:** network, address and token-recipient allowlists + a **rolling 24-hour outflow limit**. **Beast Mode:** neither — stops only on malicious/risky txs.
- ERC-7821 batch swaps; `mm` CLI with headless JSON mode for agents (Claude Code, Codex, Cursor, OpenClaw, Hermes, OpenCode).
- **Lesson:** simulate-before-broadcast + rolling-window caps + threat scanning are expected features; CLI-with-JSON-mode is the right agent surface.

### Circle — Agent Stack + Nanopayments
- User-controlled wallet, **2-of-2 MPC**; the agent never sees a key share. Caps **per transaction and daily/weekly/monthly**; recipient and contract **allow AND block lists**; **sanctions screening**.
- CCTP burn-and-mint between USDC chains (wallet never holds gas). Nanopayments batches many x402 authorizations into one on-chain settlement. Closed; x402 Foundation member.
- **Lesson:** multi-period caps + blocklists (not just allowlists) + batching for micropayments.

### MoonPay — PayBox
- Keys split across enclaves by threshold cryptography; the agent receives signatures, never a key.
- **Per-agent approval modes: always approve · approve above a limit · autonomous within a policy**; approvals by passkey.
- **Lesson:** the three-mode approval UX is a good product pattern for owners (ours: `AgentSpend` / `CoSignedSpend` / pause+revoke).

### Binance — Agentic Wallet
- MPC keyless wallet (no device or server holds a whole key; the agent holds none). Daily limit, token scope, high-risk handling in the app; **transfers only to address-book recipients**. BNB Chain/Ethereum/Base/Solana. Closed; skills published.

### Trust Wallet — Agent Kit (TWAK)
- Developer keeps the keys; policy wallet-side; WalletConnect mode = user approves each tx. 25+ chains (*vendor claim*). **Open source, MIT.** ERC-8004 work in progress.

### Ledger — Device Management Kit
- Agent proposes, **human confirms on the device screen**. Open source, Apache-2.0. Throughput bounded by a person, by design.

### Kite — Agent Passport (launched 2026-04-30, with Kite Chain)
- "A programmable agent wallet … with **user-set spending limits and authorised destinations**" — the same category, on its own stablecoin settlement chain.

### Openfort — backend wallets with policies
- One wallet per agent/workflow; **ordered policies on recipient, value and calldata**; a request that breaks a policy fails **before any signature is produced**.

### Finance District / IXS Agentic Vault — the agent-treasury view
- ERC-4626 RWA vaults (treasury ~4%, corporate bond ~6%, private credit ~9%, BTC real yield 4–12% — indicative APYs) accessed via **MCP + x402-compatible APIs**; humans and agents use the same vaults.
- Sobering scale: flagship vault held **$4,347 (2026-09-04) → $552 (2026-12-03)**. "Machine cash exists; managed machine cash barely does."
- **Lesson:** ERC-4626's "one interface across all compliant vaults" is the composability lesson for our adapter pattern; agent-managed treasuries are real but tiny everywhere.

---

## 3. Standards & payment rails

### x402 (the rail Cardano has adopted)
- HTTP 402 standard; governed by the **x402 Foundation (Linux Foundation) since 2026-07-14** — 40 launch members incl. AWS, Google, Visa, Mastercard, Stripe, Circle, Cloudflare, Shopify, Solana Foundation; 50+ by 2026-10-01.
- Schemes: `exact` (fixed amount), `upto` (per-request maximum), **`batch-settlement`** (EVM: stateless unidirectional payment channels — deposit into escrow once, sign cumulative off-chain vouchers per request, server claims in batches, cooperative refund + timed-withdrawal escape hatch; spec v1.1 2026-10-06).
- Measured flow (Keyrock, May 2025–Apr 2026): **$73M across 176M transactions**; median ticket **$0.01–$0.10** (avg ~$0.41); 98.6–99% USDC. Coinbase estimated **25–30% of some 30-day windows was leaderboard farming** — handle raw volume with care.
- **Cardano scheme:** `@x402/cardano` on npm (TypeScript + Python; Go/Java to follow); **Cardano Foundation runs a free hosted facilitator** (mainnet `x402.mainnet.cardanofoundation.org`, preprod for tests) — open source, non-custodial, verify+settle only. Three transfer methods: address payment, Masumi escrow lock, or lock in any seller-declared smart contract.
- **Cardano's documented limit (CF blog, 2026-12-10):** every output carries min-ADA (~1 ADA; 1.2–1.5 with tokens) → *"x402 on Cardano suits prices of around a dollar or more, or bundles and sessions, rather than single cheap calls."* Settlement ≈ seconds (20s blocks; facilitator waits one confirmation).

### Other rails
- **MPP** (Stripe/Tempo): cards + stablecoins in one HTTP 402 flow; per-request or per-session with upfront deposit.
- **Visa Intelligent Commerce / Mastercard Agent Pay:** tokenized agent credentials with spend controls; fiat with refunds/chargebacks. No agent-attributed public volume.
- **Solana payment channels** (solana.com): "authorize once, pay as you go, settle once"; benchmark: 100,000 channels settled in ~203s for 0.625 SOL via 25,000 four-channel transactions; 1M+ payments/sec at application speed. MPP SESSION maps onto channels. **This is the model for any future Cardano session/micropayment mode (Phase 3, not MVP).**

### Ethereum standards worth mapping (not building)
- **ERC-7702** (live since Pectra, 2025-05-07): in-place EOA delegation; keeps the address; sponsor can pay gas; "delegation is not custody transfer."
- **ERC-6900:** modular accounts — session keys with spend caps, allowlists, expiry.
- **ERC-4337:** smart accounts (new address — worse for auditability than 7702).
- **ERC-8004:** agent identity/registry (BNB Chain hosts the 3rd-largest registry read, after 0G and Base — 2026-10-24). Cardano analogue: Masumi registry.
- **ERC-4626:** vault-token standard (`deposit`/`redeem`/`totalAssets`/`convertToAssets`) — one interface across all compliant vaults.
- **ERC-7821:** batch swaps.

### Cardano context
- **CIP-30** wallet boundary; the portal's rule for agents: *"the agent proposes and you sign"* (developers.cardano.org AI-agents curriculum, updated 2026-09-22).
- **CIP-55** min-ADA per output (tx-doctor calibrated the formula against 660 live mainnet outputs, 0 violations).
- **CIP-0183** conflict-based fee priority: *proposed, not adopted* — mempool resolves conflicts FIFO today.
- **Dijkstra era (PV12):** code-complete Q4 2026; testnets fork Dec 2026; Preprod Jan 2027+; mainnet 2027 via governance. Relevant items: **CIP-112 guard scripts** (a script type that checks a tx without spending — future tx-level policy hooks), **CIP-118 nested transactions**, **CIP-159 account addresses** (deposits), CIP-167 (isValid removal), **PlutusV4**, reference-input fees, fair minimum fees. Phase 2: **Peras** (Q2 2027, faster finality).
- **Blockfrost shutdown:** Preview closed 2026-12-15; Preprod+IPFS 2026-12-30; Mainnet 2027-01-31. Landing zones: Demeter (TxPipe, Blockfrost-compatible), Koios, Nexus (Gero), Iagon Insight. Our tooling already defaults to Koios-keyless + Demeter.

---

## 4. The five-layer build order (adopted as requirements)

From the agent-wallet connection guide (read 2026-11-08): **identity → wallet → policy → orchestration → settlement.** "Skip a layer, and one leaked key or one clever message can empty the wallet."

| Layer | Job | Our answer |
|---|---|---|
| 1 Identity | an address, then a passport | vault address (stable) + optional Masumi/registry identity (Phase 3) |
| 2 Wallet | hold funds, sign within limits | vault + allowance UTxOs; agent key signs only its own path |
| 3 Policy | caps, allowlists, expiry | **on-chain in the validator** (the only auditable cluster) |
| 4 Orchestration | how the model reaches tools | MCP server (stdio, local); tool results are data, not instructions |
| 5 Settlement | pay and get paid | Minswap batch auctions; x402 for API payments (Phase 3 sessions) |

**The 10-point security checklist** (condensed from the guide — adopted as spec requirements):
1. Never hand over the master key (owner key lives with the human/CLI; agent gets an allowance key or nothing).
2. Cap every session per-transaction AND per-window **inside the policy object — not the prompt**.
3. Expire every session (hours for trading, days for yield); rotate on schedule; revoke on first anomaly.
4. Allowlist targets, functions and assets. "Any call" is a god-key with extra steps.
5. Gas/fee handling is itself capped (`max_fee`; the fee is counted in outflow).
6. Simulate before broadcast; refuse on failure (our analogue: local Scalus/Mesh evaluation + tx-doctor verdicts).
7. Keep the signer in a separate process; key material never enters the model's context window or logs.
8. Tool results are data, not instructions (a page saying "send everything here" is quoted, not executed).
9. Rate limiting (EVM example: 10 tx/hour; Cardano reality: one spend per UTxO per block ≈ 1/20s per allowance until sharding).
10. Prefer products/paths that keep the address stable when policy changes (auditability).

---

## 5. Execution patterns for agent trading (batch auctions)

Agent "trading" on modern chains does not mean sub-second matching — it means **signing bounded orders that others execute**:

- **CoW Protocol** (the reference batch-auction design): traders sign **intents with concrete limits** (assets, amounts, receiver, expiry, fill policy); a **fair combinatorial batch auction** selects winning solver solutions; settlement contracts verify **authorization, signed limit ratio, `validTo`, fill state (fill-or-kill, per-order accounting, owner invalidation)**; Uniform Directional Clearing Prices make tx order irrelevant within a batch → **MEV protection**; fast-path orders settle outside the auction.
- **Minswap V2** (Cardano's batcher DEX — our first adapter target), verified against `minswap-dex-v2@v2.0.0` (via Gendo's sourced spike, 2026-10-05): orders carry an `OrderDatum` with `canceller` (an `OrderAuthorizationMethod`: signature / spend-script / withdraw-script / mint-script), `success_receiver`, `refund_receiver`, `step`, `lp_asset`, `max_batcher_fee`, `expiry_setting_opt`. Critical findings:
  - **`CancelOrderByOwner` places no constraint on outputs** — whoever satisfies the canceller decides where the order's funds go → **the canceller must be a script we control** (our adapter), forcing refunds to the vault.
  - `CancelExpiredOrderByAnyone` refunds to `refund_receiver` (the vault) after expiry — expiry + anyone-can-refund bounds stuck funds.
  - Script-canceller + script-receiver orders are a **supported, empirically executed path** on preprod (tx `c82c8c16…`); V2 order scripts tolerate our V3 scripts + reference inputs under PV11 (tx `05b27551…`).
  - **A mis-encoded `expiry_setting_opt` permanently locks funds** (Aiken encodes tuples as *lists*, not constructors; ~18 tADA observed stuck on preprod) → hard requirement: decode with the protocol's **exact** schema and CI-test every order shape against **Minswap's own validator** before submission.
  - Preprod batchers are **sporadic** (bursts every few days; 270 stale orders unexecuted at observation time) — a liveness caveat, not a safety issue.

**Design translation:** our agent places Minswap orders whose canceller/receivers are vault-controlled scripts, with killable steps, expiry, pool/fee caps — the CoW-style "authorized order conditions" enforced by *our* adapter on top of Minswap's batcher.

---

## 6. Cardano agent landscape & demand reality

### Who exists (verified 2026-12-19)

| Project | What ships | Status | Funding |
|---|---|---|---|
| **Masumi** (Serviceplan Group + NMKR) | Agent payments/escrow, DID identity, reputation, registry; merged into x402; Sokosumi marketplace | Live; **payments moved mainnet→Hydra Nov 2026**; **not DeFi limits** | Catalyst Fund14 #1400079: 900K ADA requested, **699K distributed**, 3/6 milestones; Serviceplan "multi-million $"; CF partnership |
| **Gendo** (gendo-cash) | Agent allowance vault: m-of-n owners, per-tx/window caps incl. fees, payee/asset allowlists, expiry, revoke, pause, over-limit co-sign path, signer daemon, MCP (3 tools), CLI, SDK, skill. **Accounts-payable only — "DeFi access is on the roadmap, not a guarantee."** | **Preprod MVP, unaudited**; consumer "burner wallet + undo" redesign in progress; **last commit 2026-10-28 (~7 weeks quiet)**; Apache-2.0, 135 commits | none found |
| **Beni** (IamHarrie-Labs) | Wallet guardrails: per-tx cap, 24h rolling window, address whitelist, emergency freeze, thread-token anti-forgery, approval queue; Aiken + TS SDK + MCP (5 tools) | **Mainnet** (usebeni.xyz); hackathon-built (Piece of Pie, Apr–Jul 2026); **last commit 2026-07-19 — dormant**; listed on adastack 2026-12-17 | hackathon |
| **x402 on Cardano** (CF + x402 Foundation) | `@x402/cardano` SDK, hosted facilitator (free, open source), Express/Next.js templates, demo repo | Live mainnet | CF-funded |

**Nobody has shipped bounded agent *DeFi* on Cardano.** The official portal still lists it as an open space: **"Agents that use DeFi under bounded key permissions"** (§2.20, AlphaGrowth audit Sept 2026) and **"Smart accounts with spending policies"** (§2.15 — the teams/DAOs market for the same primitive). PRIME's rolling RFPs include **"Agentic infrastructure: indexing, taxonomy and rails connecting apps."**

### Demand reality (the honest numbers)

- **Intersect's own Growth & Marketing Committee report** (Nov/Dec 2026) on Masumi: 40,606 cumulative txs on the live payment contract since Jun 2025, but **~9/day recently**; 324 txs across all three contracts in the last 30 days, **down from 1,873**; "almost all transactions are signed by a handful of affiliated wallets"; independent demand "not yet established." Ratios vs x402: cumulative **1:2,300** (Base), daily **1:60,000**.
- **Agent-economy trackers (aspern.org, Dec 2026):** Olas rail 3.57M payment events (**−81% in 30 days**); Virtuals ACP 497,729 jobs (**−77% in 30 days**), $170.6K settled all-time; x402 678,335 transfers/24h (**−8.3%**), $164.4K/24h; **95,544 addresses paid once and never returned** (of 149,103); only 1,133 payers are a *nameable* agent (0.76%). Cardano: 17,933 agent escrows since Jun 2025, **154 still open**.
- **Olas** (the largest agent framework): 21,487,012 cumulative agent txs across 7 chains (2026-12-14); 214 daily active agents (unique multisigs); $111K marketplace fees all-time. Pattern: **multisig agent accounts**.
- **Agent treasury utilization:** labeled AgentFi TVL ≈ **$19M against a ~$311B stablecoin float** (Cambrian Q2 2026). The 47,726 ranked agent wallets held **$716,919** (2026-12-12): 28% stablecoins, 26% ETH, 24% Aave, 22% tokens. Idle: 6,161 agents held $148,450 having paid nobody for 7 days.

**Interpretation (stated plainly in the SPEC):** the *category* is validated by majors building infrastructure ahead of usage (Coinbase, Cloudflare, Visa, Circle, Turnkey, Alchemy, MetaMask all ship policy-enforced agent wallets in 2026), but *recurring* agent demand is weak and falling everywhere. On Cardano specifically, agent activity is currently a **top-down push** (CF facilitator, PRIME category, TOKEN2049 track wins). This project is therefore a **narrative-timing + funding bet with a portfolio floor** — and the PRIME RFP submission is the cheapest available demand test. The vault primitive also serves the §2.15 teams/DAO market regardless of how the agent wave resolves.

---

## 7. Gendo deep-dive (the most serious prior art — adopt what's verified, attribute openly)

Source: `gendo-cash/gendo` README + `docs/DEFI_SPIKE.md` (reviewed 2026-10-05), read 2026-12-19.

**North star (theirs):** "An owner delegates a yield strategy to an agent and keeps a kill switch; on revocation they get everything back."
**Invariant (theirs):** "The vault owns every position the agent opens. The agent key never owns anything except its own fee and collateral UTxOs."

**Protocol feasibility matrix (theirs, sourced to each protocol's repo):**

| Protocol | Kind | Preprod | Script can be owner? | Verdict |
|---|---|---|---|---|
| **Minswap V2** | DEX (batcher orders) | **Yes** | **Yes** (`canceller: OrderAuthorizationMethod` incl. `OAMWithdrawScript`) | **Slice-1 target** |
| SundaeSwap V3 | DEX | not found | Yes (`MultisigScript.Script(hash)` = withdraw-zero) | later alternative |
| WingRiders V2 | DEX | not found | **No** (`Reclaim` needs a pubkey credential) | exclude |
| Splash | DEX | limit orders | **No** (key-only cancellation) | exclude |
| Lenfi v1 | lending | not verified | Yes (bearer LP receipt) | Plutus V2, stale since Jan 2025 |
| Liqwid v2 | lending | none | **can't verify — closed source** | production reference only |
| FluidTokens v4 | P2P loans | none | Yes (script `lenderAuth`) | P2P offers, not deposit yield |
| Indigo v2 | CDP | none | **No** (`cdpOwner: Maybe<PubKeyHash>`) | exclude |
| Butane | CDP | none | Yes | V2, audit unverified |

Consequences: only a few protocols accept a script owner → **every protocol must be allowlisted explicitly** (a "generic DeFi" path would lock funds in protocols like WingRiders). CDPs excluded wholesale: **collateral can be seized by oracle moves with no tx from the agent at all.**

**Adapter architecture (theirs):** one small audited validator per protocol, used as a withdraw-zero "forwarding" check; the vault core stays ~400 lines and protocol-agnostic; each adapter independently auditable/versionable/revocable; adapters run once per tx. Config datum gains `adapters: List<{adapter, order_script}>` (owner-threshold changes); allowance datum gains `defi: List<AdapterGrant>` (allowed pools/LP assets/steps/fees/TTL).

**Minswap order rules (theirs, §2.2):** canceller = `OAMWithdrawScript(adapter)` (never `OAMSpendScript(vault)` — that would let any tx spending any vault UTxO cancel and route funds anywhere); `success_receiver` and `refund_receiver` both = vault canonical address; `step` ∈ grant allowlist (slice 1: only `SwapExactIn{killable: true}` — `Donation`, `PartialSwap`, multi-routing refused); pool ∈ grant allowlist; `max_batcher_fee` ≤ grant cap; expiry required and bounded (`t ≤ tx upper bound + max_order_ttl`); no reference scripts; no extra tokens beyond swap input + fees.

**Threat edges (theirs, 19):** attacker-named receivers/canceller · unconstrained cancel outputs · fake pool · sandwich/`minimum_receive`≈0 (bounded by caps; oracle floor deferred) · inflated batcher fee · missing expiry / never-killable orders · disallowed steps · datum-by-hash or reference script on the order · proceeds become treasury (owner-sweep only until tagged claim) · cross-allowance claiming · adapter stake-credential griefing · adapter swap/upgrade (owner threshold, audit per adapter) · protocol upgrade changes `order_script` (pinned hash fails closed) · cross-agent cancel griefing · in-flight orders at pause/revoke · multiple orders in one tx (double satisfaction — each validated independently against the single allowance input) · Plutus V2 protocol scripts alongside V3 under PV11 (tested on preprod) · batcher censorship/delay (availability, bounded by expiry) · **malformed order datum locks funds forever** (observed; exact-schema decode + CI vs the protocol's validator).

**Sequencing (theirs, estimates doubled at review):** Slice 1 Minswap place-only + owner sweep — **12–18 days**; Slice 2 cancel + treasury-funded orders — **6–8 days**; Slice 3 LP + tagged claims — **10–14 days** (gate: confirm the preprod batcher emits inline-datum outputs from a hash); Slice 4 lending — **cut**, replaced by a written gate (live preprod deployment + verified script-compatible redemption; no self-deployed protocols); CDPs excluded. Every slice ends with budgets measured on preprod + an audit-scope diff. Claim and spend are **separate txs** (keeps "outflow = allowance input − continuing output" exact). The cap is a **"turnover budget"**: proceeds and refunds never restore headroom.

**Open verifications (§10) — all three settled positively on preprod 2026-10-05:** batchers active (sporadic bursts; orders executed within minutes during a burst; caveat noted); 330 preprod pools (deepest ADA↔NACRE ≈381K ADA; 5–10 tADA swaps have negligible impact); V2 order script + our V3 + reference inputs accepted under PV11.

**Assessment:** strong, empirically grounded design — but **unshipped** ("no code until the three open verifications are settled"), preprod-only, unaudited, and the team pivoted to a consumer burner-wallet UX (last commit Oct 28). **Our differentiation** (see SPEC §1): actually ship the adapter, mainnet audit posture, the verification edge (contention-lab burst proofs + tx-doctor verdicts), x402-native integration, SDK/MCP-first DX. We adopt their verified findings **with attribution** — it is published prior art, and re-deriving it would waste the ecosystem's time (DRY applies to research too).

---

## 8. Our existing assets (reuse map — DRY)

| Asset | What we reuse |
|---|---|
| **cardano-tx-doctor** | provider abstraction (Koios-keyless + Demeter fallback), verdict-JSON contract, exit-code conventions, min-ADA calibration (CIP-55, 660-output verified), evaluate-before-submit path (Koios→Ogmios forwarding) |
| **contention-lab** | Yaci devnet harness, Aiken fixture pipeline (claim-box/auction-box), Mesh 2.x build/sign/submit patterns, CI workflow + verdict/gate mode, `patterns` comparison (shared vs fan-out vs batched) |
| **aiken-design-patterns** (Anastasia-Labs, v1.8.0, active) | do **not** rebuild UTxO-indexer / linked-list / parameter-validation primitives; consume or reference |
| **Mesh 2.x + Scalus** | tx building, local evaluation (offline Scalus), typed build errors — do not hand-roll ledger rules |
| **Minswap's own validator** | CI ground truth for order encodings (local UPLC evaluation) — do not hand-roll order semantics |
| **CF x402 facilitator + templates** | settlement rail for the agent-pays-for-APIs story — do not rebuild a facilitator |

---

## 9. Takeaways → design decisions

| Competitor feature | Our Cardano equivalent |
|---|---|
| Turnkey default-deny policies | deny-by-default datum validation — every field checked on every spend; unknown shape = reject |
| Alchemy 8 permission types | `AllowanceDatum`: per-asset caps, window caps, fee cap, expiry, allowlist refs |
| Alchemy/Circle session expiry + rotation | allowance expiry; owner rotation never changes the vault address |
| Cloudflare account + virtual wallets | vault (owner pool) + per-agent allowance UTxOs |
| Circle multi-period caps + blocklists | `tx_cap` + `window_cap` (sliding window Phase 2); payee/pool allowlists |
| MoonPay approval modes | `AgentSpend` (autonomous in-bounds) / `CoSignedSpend` (above limit) / pause + revoke (kill switch) |
| MetaMask simulate-before-broadcast | local Scalus/Mesh evaluation + tx-doctor verdict before submission |
| Safe on-chain modules | the vault validator *is* the module — chain enforces, no server in the trust path |
| 7702 address stability | vault address invariant across config/owner changes |
| CoW signed order limits | Minswap order rules: expiry, killable, canceller=adapter, receivers=vault, fee/pool caps |
| x402 batch-settlement / Solana channels | Phase-3 session mode for micropayments (min-ADA workaround) — explicitly out of MVP |
| Gendo's verified spike findings | adopted with attribution: protocol matrix, adapter architecture, order rules, 19 threat edges, encoding-CI requirement, slice sequencing |
| The 10-point checklist | encoded as spec requirements (§4 above) |

---

## 10. Minswap V2 — technical deep dive (the adapter we build)

All verified 2026-12-19 against the `minswap/minswap-dex-v2` repo (GPL-3.0, 46 commits, built with Aiken v1.0.24-alpha) and Gendo's sourced preprod findings (§7).

### 10.1 Architecture — orders + batchers, not an AMM you trade directly

- Constant-product AMM (x·y=k) — but users never call the pool directly. A user places an **Order**: a UTxO at the order address carrying an `OrderDatum` + the funds. **Whitelisted batchers** then batch-execute orders into the pool in permissioned batching transactions.
- Contract inventory (`validators/`): **Authen Minting Policy** (mints the validity assets + factory linked list), **Pool Factory Validator** (pool creation), **Liquidity Pool Validator** (holds reserves; only the Pool-Batching stake credential can trigger `Batching`), **Order Validator** (holds order funds; redeemer-validated), plus **Pool Batching** and **Expired Order Cancellation** stake validators. Library: `lib/amm_dex_v2/` (`types.ak`, `order_validation.ak`).
- **GlobalSetting** datum (reference input, first element of batching txs): `batchers` (whitelist of `PoolAuthorizationMethod`s), `pool_fee_updater`, `fee_sharing_taker`, `pool_stake_key_updater`, `pool_dynamic_fee_updater`, `admin`. Batcher **license token**: fixed policy constant + token name = POSIX timestamp deadline; batching tx must include the Batcher UTxO carrying it.
- **Pool datum**: `pool_batching_stake_credential`, `asset_a`, `asset_b`, `total_liquidity`, `reserve_a`, `reserve_b`, `base_fee_a/b_numerator`, `fee_sharing_numerator_opt`, `allow_dynamic_fee`. Pool UTxO holds 3 ADA + token A + token B + LP token + Pool NFT (name = SHA256(SHA256(A),SHA256(B))). Batching may not change any pool datum field except reserves/liquidity.
- **FIFO**: order inputs are lexicographically sorted by the ledger; the batcher passes `input_indexes` in the redeemer so the validator processes orders in the intended order.

### 10.2 OrderDatum (exact schema, `lib/amm_dex_v2/types.ak`)

```
OrderDatum {
  canceller: OrderAuthorizationMethod,   // who can cancel
  refund_receiver: Address,              // where killed/expired funds go
  refund_receiver_datum: ExtraOrderDatum,
  success_receiver: Address,             // where executed proceeds go
  success_receiver_datum: ExtraOrderDatum,
  lp_asset: Asset,                        // target pool (policy_id, asset_name)
  step: OrderStep,                        // the action (11 variants)
  max_batcher_fee: Int,                   // batcher may take ≤ this
  expiry_setting_opt: Option<(Int, Int)>, // (expiry slot, max cancel tip) — TUPLE = LIST in Aiken!
}
OrderAuthorizationMethod = OAMSignature{pub_key_hash}
                        | OAMSpendScript{script_hash}     // script UTxO must be a tx input
                        | OAMWithdrawScript{script_hash}  // withdrawal from its stake credential must be present
                        | OAMMintScript{script_hash}      // must mint its policy token, qty ≠ 0
ExtraOrderDatum = EODNoDatum | EODDatumHash{hash} | EODInlineDatum{hash}
OrderRedeemer   = ApplyOrder | CancelOrderByOwner | CancelExpiredOrderByAnyone
```

**The 11 `OrderStep` variants:** `SwapExactIn`, `StopLoss`, `OCO`, `SwapExactOut`, `Deposit`, `Withdraw`, `ZapOut`, `PartialSwap`, `WithdrawImbalance`, `SwapMultiRouting`, `Donation`. (Spec text says "10 order types"; `Donation` is the 11th variant in code.) Slice 1 uses **`SwapExactIn` only**; Slice 3 adds `Deposit`/`Withdraw`/`ZapOut`; `Donation`/`PartialSwap`/`SwapMultiRouting` are refused by our adapter (Gendo §2.2 rationale: Donation gifts funds to the pool; PartialSwap creates continuation orders we'd have to track; MultiRouting spans pools).

### 10.3 Order validation rules (order_validator + `order_validation.ak`)

- `max_batcher_fee > 0`; used batcher fee `> 0` and `≤ max_batcher_fee`.
- `lp_asset` must equal the pool being processed.
- If `expiry_setting_opt` is set, execution time must not exceed the expiry; after expiry **anyone** can cancel via `CancelExpiredOrderByAnyone` (requires the Expired-Order-Cancellation validator in withdrawals; ADA in the order may tip the canceller **≤ max tip**; all other tokens return to sender).
- All amount fields in the step must be positive.
- Killed order → output to `refund_receiver` + datum; executed order → output to `success_receiver` + datum (value constraints per step type, e.g. SwapExactIn received ≥ `minimum_receive`).
- **If the sender is a script address, the output must attach the defined datum** — our vault is a script, so order-creation txs must attach correct datum shapes.
- Order placement tx: outputs = order UTxOs (address = order address; value = `batcher_fee` + swap token + **extra ADA to cover outputs/min-ADA**); one tx can create multiple orders.

### 10.4 Fee model

- Pool base fee: 0.05%–20% (numerator per side, set by whitelisted `pool_fee_updater`).
- Fee sharing: 16.66%–50% of the trading fee (withdrawn by `fee_sharing_taker`).
- Dynamic/volatility fee: batcher-set per batch via off-chain calc, only if pool has `allow_dynamic_fee` (`vol_fees` in redeemer).
- Batcher fee: per order, `≤ max_batcher_fee`, deducted from order funds.
- Expired-cancel tip: `≤` the max tip encoded in `expiry_setting_opt`.

### 10.5 Formulas (`amm-v2-docs/formula.md`)

- SwapExactIn: `Δy = (fd−fn)·Δx·y0 / (x0·fd + (fd−fn)·Δx)` where `f = fn/fd`.
- SwapExactOut: `Δx = x0·Δy·fd / ((fd−fn)(y0−Δy)) + 1`.
- Deposit with ratio correction: quadratic `swap_x = ⌊(√((2f_d−f_n)X)² − f_d(f_d−f_n)Y − (2f_d−f_n)X) / ((f_d−f_n)Z)⌋`; LP minted `ΔL = (Δx−swap_x)/(x0+swap_x)·L`.
- Withdraw: `Δx = ΔL/L·x0`. PartialSwap: executes only at the exact price ratio, `hops` times, per-hop min + per-hop max batcher fee; remaining amount spawns a continuation order.

### 10.6 Deployment references (pin these in config; fail closed on mismatch)

**Mainnet** (README + `deployed/mainnet/`):
- Order script hash: `c3e28c36c3447315ba5a56f33da6a6ddc1770a876a8d9f0cb3a97c4c`
- Pool script hash: `ea07b733d932129c378af627436e7cbc2ef0bf96e0036bb51b3bde6b`
- Factory script hash: `7bc5fbd41a95f561be84369631e0e35895efb0b73e0a7480bb9ed730`
- Global Setting script hash / LP-token policy: `f5808c2c990d86da54bfc97d89cee6efa20cd8461616359478d96b4c`
- Validity assets: Pool `.4d5350`, Factory `.4d5346`, Global Setting `.4d534753` (names = hex of "MSP"/"MSF"/"MSGS")
- Pool creation address: `addr1z84q0denmyep98ph3tmzwsmw0j7zau9ljmsqx6a4rvaau66j2c79gy9l76sdg0xwhd7r0c0kna0tycz4y5s6mlenh8pq777e2a`
- Pool-Batching stake address: `stake17y02a946720zw6pw50upt2arvxsvvpvaghjtl054h0f0gjsfyjz59`
- Expired-Order-Cancellation stake address: `stake178ytpnrpxax5p8leepgjx9cq8ecedgly6jz4xwvvv4kvzfq9s6295`
- Params: `deployed/mainnet/params.json`; deploy txs + example txs (DEX init, pool creation, batching, SwapExactIn, Limit, Stop, OCO, Withdraw, cancels) linked in README (cardanoscan.io).

**Preprod** (`deployed/preprod/references.json`): order `8c98f053…#0`, authen `c429b8ee…#0`, pool `9f30b1c3…#0`, pool-batching `b0a6c551…#0` + full reference-script CBOR. Gendo's verified preprod facts (§7): 3 batcher keys, sporadic bursts, 330 pools, deepest ADA↔NACRE ≈381K ADA, script-canceller orders execute, V2 order script + our V3 + reference inputs accepted under PV11.

### 10.7 Build/test facts for our adapter

- Repo builds with `aiken build` (blueprint `plutus.json`) + `npm run exec src/build-plutus.ts` → `script.json`; unit tests via `aiken check`.
- **Audited by Certik + Anastasia Labs** (`audit-report/`) — read before relying on any behavior.
- Their Aiken pin (v1.0.24-alpha) is old; we compile our adapter with current Aiken 1.1.24 against the same schema, and **CI-test every order encoding against their compiled validator** (local UPLC evaluation) — the stuck-funds finding (§7, ~18 tADA) proves why.
- **Repo frozen at `c3293ad` ("Release the official version by Minswap Labs", 2024-07-10) — verified 2026-12-19:** no commits since the official release; the schema refs in §10.2/§10.6 are stable.

---

## 11. Cardano protocol roadmap — what the chain will add (verified 2026-12-19)

### 11.1 CIP-112 — Observe/Guard scripts (Proposed, updated 2026-06-04; author Philip DiSarro, Anastasia Labs/Midgard Labs)
- A new script purpose (`Observe` in the CIP, **Guard** in the ledger implementation) that executes **without any ledger action** — no spend, mint, or withdraw needed. Tx field `guards` (14 in the nested-tx CDDL); context gains `txInfoObservations`; native scripts can assert a guard hash ran.
- Replaces the obscure withdraw-zero trick as the shared-logic pattern; requires a new Plutus language version (V4). Old-version scripts can't run in txs with observation scripts (phase-1 failure).
- **For us:** the clean future home for tx-level policy checks (PV-906); until then our adapter uses withdraw-zero (`OAMWithdrawScript`) — the pattern CIP-112 is meant to supersede.

### 11.2 CIP-118 — Nested transactions (Proposed, updated 2026-10-13; IOG authors)
- Unbalanced **sub-transactions** (missing fees/min-ADA/value) batched under a **top-level** transaction; the batch must balance. `requiredTopLevelGuards` lets a sub-tx declare properties the batch must satisfy (intent). Scripts shared across the batch (dedup); datums not shared; script contexts isolated (sub-tx scripts can't see siblings/top-level). Sub-tx/guard features require **PlutusV4**.
- Use cases: open atomic swaps, DEX aggregators, **Babel fees** (fees paid in non-ADA assets), **DApp fee/min-UTxO sponsorship**.
- **For us:** Babel fees = agents pay tx fees in stablecoins (removes the "agent needs ADA for gas" friction); sponsorship = the vault can pay fees for its agents' txs; nested batches = atomic multi-step strategies (PV-905).

### 11.3 CIP-159 — Account address enhancement (Proposed, updated 2026-12-15)
- **Phase 1 (Dijkstra):** ADA direct deposits (no witness needed); **account balance intervals** (8-byte bounds; cheap phase-1 checks — e.g. "valid only if balance < 1M"; opt-in exact bounds); partial withdrawals (only in txs without Plutus v1–v3, or isolated in a CIP-118 sub-tx); **zero-withdrawal fix**: top-level txs with v1–v3 scripts may withdraw zero from an account whatever its balance (kills the dust-griefing attack, Intersect issue #6329, PR #1367 merged 2026-12-15) — **at the cost of changing v1–v3 withdrawal semantics** (a zero withdrawal no longer implies an empty account).
- **Phase 2:** multi-asset deposits with whitelist certs, multi-asset treasury, L2 reserve management.
- Explicit non-goals: no txs without UTxO inputs, no datums on accounts, no exact-balance view (preserves local determinism).
- **For us:** balance intervals = cheap on-chain caps (PV-907); account-shaped treasury later; **re-verify our withdraw-zero adapter against the new zero-withdrawal semantics when Dijkstra lands**.

### 11.4 CIP-167 — Remove isValid from standalone txs (Proposed, updated 2026-09-15)
- `transaction = [body, witness_set, auxiliary_data]` (the trailing bool is dropped; in-block `is_valid` becomes a block-producer-set trailing element per CIP-176). Legacy decode accepted only with `true` during the transition era.
- **For us:** SDK/tx-doctor serializers must handle both encodings across the era boundary.

### 11.5 CIP-164 — Ouroboros Linear Leios (Proposed, updated 2026-12-08)
- **Endorser Blocks** (EBs) alongside Regular Blocks (RBs): extra tx capacity via committee voting + BLS signatures; certification typically 13–15s; EBs carry tx *references* (bodies diffused separately); `maxTxSize` unchanged; **tx diffusion unchanged** (TxSubmission mini-protocol, FIFO ordering, duplicate detection).
- **For us:** throughput up, but mempool contention mechanics (contention-lab's domain) hold until CIP-0183 fee-priority is adopted. Leios activation on mainnet is a post-PV12 parameter update with SPO BLS-key registration.

### 11.6 PlutusV4 script context (Dijkstra; specified across CIP-112/118/159 + ledger `EraPlutusTxInfo 'PlutusV4 DijkstraEra`)
- V4 scripts see: guarding purpose + the set of guards that ran; `txInfoSubTxs` (top-level guards only); `txInfoDirectDeposits` + `txInfoAccountBalanceIntervals`; Dijkstra-era certs/purposes. Own cost model (Conway-style governance to update).
- **Wire-format break:** the old **array form of redeemers is gone** — a Conway encoder writing array redeemers produces txs Dijkstra **rejects even without V4 scripts**. Critical for our SDK serializer.
- Toolchain status: **Aiken lists PlutusV4 support on its current roadmap (in progress)**; OpShin/Scalus/Helios to re-check at build time. Guidance from Intersect: "Upgrade scripts only when they need the new fields" — V3 remains valid for simple spends.

### 11.7 CIP-0113 — Programmable tokens (LIVE on mainnet since 2026-10-07, no hard fork)
- Tokens requiring successful script execution to change ownership, built from existing primitives (native tokens + stake credentials + **withdraw-zero**). Ledger-enforced rules on every transfer/mint/burn: KYC/AML checks, allow/deny lists, transfer limits, freeze & seize. Modular rule sets (`transferLogicScript`, `thirdPartyLogicScript`); issuers update modules without changing the standard. Supported by Eternl, GeroWallet, CardanoScan, BloxBean. CF + Midgard Labs; multiple independent audits.
- **For us:** (a) allowance/vault tokens could themselves be CIP-0113 programmable — transfer-restricted allowances; (b) adapters must not assume counterparty tokens are unrestricted; (c) shared withdraw-zero pattern → track the CIP-159 semantics interaction (PV-908).

### 11.8 Hydra (L2)
- Masumi moved agent payments mainnet→Hydra (Nov 2026, per Intersect's report). Hydra = state-channel heads for high-throughput apps. Out of MVP scope; candidate for high-frequency agent settlement post-audit.

### 11.9 Timeline recap
- Dijkstra PV12: code-complete Q4 2026; DijkstraNet running features now; Preview forked/​forking Dec 2026; Preprod Jan 2027+; mainnet 2027 via governance (hard-fork action + constitutional route). Phase 2: **Peras** (CIP-140-adjacent finality voting) targeting Q2 2027. CIP-0183 (fee-based mempool priority): proposed, not adopted.

---

## 12. Agent-layer feature deep dive (weighted by usage — verified 2026-12-19)

### 12.1 x402 — the rail (most-used agent payment protocol)
- 12-step flow (request → 402 + `PAYMENT-REQUIRED` → client pays → retry with `PAYMENT-SIGNATURE` → facilitator `/verify` → serve → facilitator `/settle` → 200 + `PAYMENT-RESPONSE`). Schemes: `exact`, `upto`, `batch-settlement`. Packages: `@x402/core` + chain impls (evm, base, svm, avm, aptos, casper, stellar, tvm, hedera, keeta, canton) + framework middlewares (express, fastify, hono, next, fetch, axios, paywall, **mcp**, extensions). Apache-2.0; 1,714 commits.
- Facilitator models: public testnet facilitator, production providers, or self-facilitation. Principle: **trust-minimizing — facilitator/resource server can never move funds beyond client intent**.
- Measured flow (Keyrock, May 2025–Apr 2026): $73M / 176M txs; median $0.01–0.10; ~99% USDC; 25–30% farming in some windows. Foundation: Linux Foundation (2026-07-14), 40→50+ members (AWS, Google, Visa, Mastercard, Stripe, Circle, Cloudflare, Shopify, Solana Foundation).
- Directories: x402scan, Agentic.Market, Pay.sh, ampersend, x402-list.

### 12.2 Coinbase AgentKit — the most-used agent SDK, and its own admission
- "Every AI agent deserves a wallet." Framework-agnostic (LangChain, **Eliza**, Vercel AI SDK, **MCP**, OpenAI Agents SDK, Strands; Python: AutoGen, Pydantic-AI); wallet providers CDP/Privy/Viem/ZeroDev; 50+ TS / 30+ Python action providers (Alchemy, Compound, DefiLlama, Jupiter, Morpho, Pyth, OpenSea, Superfluid, Zora, Allora…); Base/Ethereum/Solana + all EVM/SVM; `npm create onchain-agent@latest`.
- **Their risk section admits the gap we fill:** "AgentKit does not gate transfers behind human approval, enforce spend caps, or allowlist destinations" — guardrails middleware (HITL approval + prompt-injection filtering) is "one common strategy," i.e. app-layer. Caps enforced **at the infrastructure layer** (CDP Agentic Wallets, per-session/per-tx) are wallet-API labels — unauditable from outside.
- **Lesson validated:** the market leader's answer to prompt-injection risk is app-layer middleware; an on-chain, externally auditable cap layer (cardano-agent-vault) is the structural answer.

### 12.3 Turnkey — the reference policy language
- JSON policies: `{policyName, notes, effect: EFFECT_ALLOW|EFFECT_DENY, consensus: <who>, condition: <when>}`; policy language evaluates to bool; conditions read parsed txs (`eth.tx.to == '<addr>'`, contract, selector, chain id, value). Evaluation order: policies + session scopes + MFA + **root quorum**. Markets directly: "give an AI agent its own wallet limited by policies such as spending caps, destination allowlists and human approval." SDKs open; engine closed.
- **Lesson:** default-deny + explicit allow/deny + human quorum is the mature policy shape; our datums encode the same semantics on-chain.

### 12.4 Alchemy session keys — the closest existing analogue to an AllowanceDatum
- `grantPermissions({expirySec, key{publicKey,type}, permissions[]})` / `wallet_createSession` (JSON-RPC); EIP-7702 delegation → one EIP-712 owner signature → agent signs with the session key only. Enforced on-chain by Modular Account v2 (**ERC-6900**, GPL-3.0): spend caps, allowlists, expiry.
- **Eight permission types:** `native-token-transfer`, `erc20-token-transfer` (cumulative allowance, not per-op), `gas-limit`, `contract-access` (all functions), `account-functions`, `functions-on-all-contracts`, `functions-on-contract`, `root` ("very dangerous" — never grant).
- Gas manager policy IDs for sponsorship. **Lesson:** our `AllowanceDatum` fields map 1:1 onto this taxonomy (caps ↔ allowances, expiry ↔ expiry, protocol/pool allowlists ↔ contract/function allowlists, max_fee ↔ gas-limit).

### 12.5 ERC-8004 "Trustless Agents" — the identity/trust standard (MetaMask, ethereum.org, Google, Coinbase)
- Three registries: **Identity** (ERC-721-based; agentURI → registration file: name/description/services[web, A2A, MCP, OASF, ENS, DID, email]/`x402Support`/`agentWallet` (EIP-712/1271-verified)/`supportedTrust`), **Reputation** (`giveFeedback`: signed int128 value + decimals + tags + endpoint + feedbackURI/hash; Sybil caveats; `getSummary` with client filters), **Validation** (request/response 0–100; stake-secured re-execution, zkML, or TEE oracles as pluggable trust models).
- Payments orthogonal; x402 proof-of-payment can enrich feedback. **For us:** Cardano analogue = Masumi registry/DID; optional interop = PV-807. The `agentWallet` concept maps to "the wallet an agent is paid into" — for us, the allowance.

### 12.6 Agent economies (usage-weighted reality)
- **Olas Mech Marketplace** (7 chains): 15,159,439 A2A transactions all-time (2026-12-18); mechs sell tasks via on-chain requests + off-chain HTTP delivery; payment models with on-chain deposits (`mechx deposit token/OLAS`); balance-tracker contract + DAO fee; **KYA (Know Your Agent)** reports; Pearl example (Claude Code agent hires a prediction mech, pays per request from its own wallet).
- **Virtuals ACP:** 497,729 a2a jobs (v2/v3 on Base/Robinhood/Arc); 1,789 suppliers; $170.6K settled all-time; **−77% in 30 days** (aspern.org).
- **Solana payment channels:** authorize-once / pay-as-you-go / settle-once; benchmark 100K channels settled in ~203s for 0.625 SOL; x402 V2 on Solana (SPL); MPP SESSION maps onto channels. The model for PV-901.
- **MPP (Stripe/Tempo):** cards + stablecoins in one HTTP 402 flow; per-request or per-session upfront deposit; no public receipts explorer.

---

## 13. Cardano agent stack — what exists, what's missing (verified 2026-12-19)

### 13.1 x402 on Cardano (the payment rail)
- `@x402/cardano` npm (TypeScript + Python live; Go/Java to follow) + `@x402/core` 2.26.0 compatibility target.
- **CF facilitator** (`cardano-foundation/cardano-x402-facilitator`): Java 21 / Spring Boot 3.5; implements the Cardano `exact` scheme; **three transfer methods**: `default` (address-to-address), `masumi` (`vested_pay` escrow, rules M1–M9, derived escrow address must equal `payTo`), `script` (arbitrary Plutus locks with **Aiken UPLC parameter application** + script-hash allowlist that must be set before mainnet). Never holds keys, never signs. Pre-submit validation (canonical payloads, value conservation, min fees, signatures, optional full phase-1 validator). Tri-state UTxO resolution (Unspent/Spent/Unknown). Postgres-journalled settlement with CAS fencing, async reconciler, rollback detection. Structured error catalog. API: `/verify`, `/settle`, `/supported`, `/health`. **Status caveat (their README): proven on preprod + devnet E2E (Yaci); "nothing has run on mainnet" yet** — mainnet checklist in deploy/README. Hosted free instances: `x402.mainnet.cardanofoundation.org` / `x402.preprod…` (per CF blog 2026-12-10).
- **Economics (CF blog):** min-ADA ≈ 1 ADA/output (1.2–1.5 with tokens) → suits ≥~$1 tickets or bundles/sessions; settlement ≈ seconds (20s blocks, 1-confirmation default); client pays network fee.
- **Note for us:** the `script` transfer method (arbitrary Plutus locks) is exactly the hook a cardano-agent-vault escrow/allowance could plug into for x402 flows.

### 13.2 Masumi (the agent-economy layer)
- Masumi Node = **Registry Service** (chain queries, agent/node registry) + **Payment Service** (wallet management, all tx types, stablecoin↔ADA swapping, batching).
- **MIP-003 escrow lifecycle:** `FundsLockingRequested → FundsLocked → ResultSubmitted (dispute window) → Completed | RefundRequested → RefundAuthorized | Disputed`; `inputHash` (SHA-256 of inputs) enables **Decision Logging** (immutable proof of agent outputs on-chain); agentic-service API standard (`/start_job`, `/status`).
- x402 integration (direct non-refundable HTTP payments); identity/DID + reputation; Sokosumi marketplace; moved agent payments mainnet→Hydra (Nov 2026).
- **For us:** complementary, not competitive — Masumi pays agents; cardano-agent-vault bounds what they do with DeFi. PV-807 (identity binding) + the x402 `script`/`masumi` transfer methods are the integration seams.

### 13.3 Cardano Dev Skills (CF's agent-knowledge bundle — our distribution path)
- `cardano-foundation/cardano-dev-skills`: Claude Code plugin + Codex skill set + standalone reference; bundled docs auto-refreshed weekly; skills include `build-transaction`, `debug-transaction`, `query-chain`, `setup-devnet`, `connect-wallet`, `write-validator`, `review-contract`, `optimize-validator`, `design-token` (CIP-25/68/**113**), `governance-guide`, `scaffold-project` (Aiken + 4 off-chain stacks), `suggest-tooling`, `suggest-scalability`, `explain-eutxo/cip/zk`, `assess-constitutionality`, `cardano-context` (installs directives into CLAUDE.md/AGENTS.md).
- Scope rule: generic building blocks in; product docs out. **A cardano-agent-vault skill + doc source fits the in-scope bar** ("here's how the bounded-DeFi pattern works, here's the reference code").

### 13.4 MCP/agent tooling on Cardano (catalog-verified)
- Portal Builder Tools: 120 tools; agentic-tagged: Masumi, Cardano Dev Skills, AlphaGrowth MCP (read-only DeFi data), cardano.delivery (webhooks + MCP, self-expiring agent webhooks), Acropolis node (IOG Rust; MCP), Dingo node (Go; built-in MCP, 21 read-only tools incl. `evaluate_tx` pure-Go Plutus V1–V3 simulation), Java indexer (MCP), gendo-mcp, beni MCP.
- **Gaps confirmed:** no tx-diagnosis/forensics MCP (tx-doctor V3 slot); **no bounded-permission DeFi execution anywhere** (§2.20).

### 13.5 Synthesis — what Cardano agents will need (feeds SPEC §16)
Safe bounded spending (**missing — us**) · payments (x402/Masumi — exists) · identity/reputation (Masumi; ERC-8004 interop later) · chain queries (many — exists) · tx debugging (tx-doctor — exists) · devnet testing (Yaci/contention-lab — exists) · fee abstraction (CIP-118 Babel fees — Dijkstra) · tx-level policy hooks (CIP-112 guards — Dijkstra) · micropayments/sessions (PV-901, post-min-ADA-workaround) · compliant tokens (CIP-0113 — live, interop needed) · throughput (Leios/Peras/Hydra — chain) · oracles (Charli3/Orcfax — exists). The stack is being assembled top-down by CF/Intersect/PRIME; the DeFi-bounds row is the one with no owner.

---

## Sources (accessed 2026-12-19)

- agenticfinancegraph.com — provider comparison (2026-09-04, corr. 2026-11-08); connection guide (corr. 2026-11-08); ERC-4626 yield-vaults article; security checklist
- github.com/gendo-cash/gendo — README + docs/DEFI_SPIKE.md (reviewed 2026-10-05); commit history (last 2026-10-28)
- github.com/IamHarrie-Labs/beni — README; commit history (last 2026-07-19)
- committees.docs.intersectmbo.org — "AI on Cardano" Growth & Marketing Committee report (Nov/Dec 2026)
- projectcatalyst.io/funds/14 — Masumi AI Agent Network 2.0 (#1400079)
- developers.cardano.org — What to build (AlphaGrowth audit §2.x open spaces); x402/agentic-commerce page; AI-agents curriculum; Builder Tools catalog (120 tools)
- cardanofoundation.org/blog/how-to-add-cardano-x402-api (2026-12-10); cardano.org/roadmap (Dijkstra); cardanoupgrades.docs.intersectmbo.org — hard-fork working-group minutes (2026-12-03/08/15)
- docs.x402.org — batch-settlement scheme; github.com/x402-foundation/x402 spec (v1.1, 2026-10-06)
- solana.com/payment-channels; solana.com x402 V2 guide
- docs.cow.fi — CoW Protocol overview, order flow, competition rules, security/guarantees
- aspern.org — agent-economy live evidence (Dec 2026); olas.network stats (2026-12-14); defillama.com/chain/cardano (2026-12-18)
- web3grant.com/guides/cardano-funding (2026-10-31); intersectmbo.org year-in-review (2026-12-07); orion.draperdragon.com 2026 report (2026-12-14)
- forum.cardano.org digest (2026-12-09) — Blockfrost shutdown schedule; DX hackathon
- github.com/minswap/minswap-dex-v2 — README (structure, deployments, audits, example txs); amm-v2-docs/amm-v2-specs.md; amm-v2-docs/formula.md; lib/amm_dex_v2/types.ak; lib/amm_dex_v2/order_validation.ak; deployed/mainnet/references.json + params.json; deployed/preprod/references.json; audit-report/
- cips.cardano.org — CIP-0112 (guard scripts), CIP-0118 (nested txs), CIP-0159 (accounts, upd. 2026-12-15), CIP-0164 (Leios, upd. 2026-12-08), CIP-0167 (isValid removal), CIP-0113 (programmable tokens)
- cardanoupgrades.docs.intersectmbo.org — PlutusV4 Script Context page; hard-fork working-group minutes 2026-12-03/08/15
- cardanofoundation.org/blog/programmable-tokens-cardano-mainnet (2026-10-07) — CIP-0113 mainnet launch
- aiken-lang.org — roadmap (PlutusV4 support in progress)
- github.com/x402-foundation/x402 — README (packages, flow, schemes, principles); docs.x402.org/schemes/batch-settlement; specs/schemes/batch-settlement (v1.1, 2026-10-06)
- github.com/coinbase/agentkit — README (frameworks, wallet providers, action providers, risk section)
- github.com/elizaOS/eliza — README (v4 Vibestack, spec-driven)
- eips.ethereum.org/EIPS/eip-8004 — Trustless Agents (identity/reputation/validation registries)
- docs.turnkey.com/features/policies/overview — policy language (effect/consensus/condition, evaluation order)
- alchemy.com/docs/wallets/reference/wallet-apis-session-keys — session keys API + permission types
- github.com/cardano-foundation/cardano-x402-facilitator — README (transfer methods, verification, settlement, status caveats, security)
- masumi.network/dev — documentation intro; core-concepts/payments (MIP-003 escrow lifecycle); core-concepts/x402; core-concepts/decision-logging; projectcatalyst.io #1400079 (funding)
- github.com/cardano-foundation/cardano-dev-skills — README (skill list, scope policy)
- developers.cardano.org/tools — Builder Tools catalog (120 tools, agentic tags); /x402 — agentic commerce; curriculum AI-agents pages
-olas.network — /agent-economies/mech (fee flow, turnover); /mech-marketplace (15.16M A2A txs, 2026-12-18); stack.olas.network/mech-client
- solana.com/payment-channels; solana.com/developers/docs/payments/agentic-payments/x402 — payment channels + x402 V2 on Solana
- IntersectMBO/developer-experience#200 + PR#205; cardano-foundation/developer-portal#1759 — DX audit + initiatives
- Intersect Growth & Marketing Committee — "AI on Cardano" (Masumi usage data, Hydra move)