# cardano-agent-vault — Resource & Link Log

Every source behind RESEARCH.md and SPEC.md, organized for build-time reference. All accessed/verified **2026-12-19**. Keep this file updated when the build touches any of these.

---

## 1. Minswap V2 — the adapter target

| Link | What it is | Why we need it |
|---|---|---|
| https://github.com/minswap/minswap-dex-v2 | Repo (GPL-3.0, 46 commits, Aiken v1.0.24-alpha) | Contract source of truth; README has deployments + example txs |
| https://raw.githubusercontent.com/minswap/minswap-dex-v2/main/amm-v2-docs/amm-v2-specs.md | Full protocol spec | Order/pool/batcher validation rules (§3.3, §3.4) — adapter conformance |
| https://raw.githubusercontent.com/minswap/minswap-dex-v2/main/amm-v2-docs/formula.md | AMM math | minimum_receive / expected_receive calculations in the SDK |
| https://raw.githubusercontent.com/minswap/minswap-dex-v2/main/lib/amm_dex_v2/types.ak | All type definitions | OrderDatum, OrderStep (11 variants), OAM enum, ExtraOrderDatum — exact encoding source |
| https://github.com/minswap/minswap-dex-v2/blob/main/lib/amm_dex_v2/order_validation.ak | Order validation library | The checks our CI must mirror against their validator |
| https://github.com/minswap/minswap-dex-v2/tree/main/validators | authen_minting_policy.ak, factory_validator.ak, pool_validator.ak, order_validator.ak | Read order_validator.ak before writing the adapter |
| https://github.com/minswap/minswap-dex-v2/blob/main/deployed/mainnet/references.json + params.json | Mainnet deployment refs | Pin script hashes/addresses; fail closed on mismatch |
| https://github.com/minswap/minswap-dex-v2/blob/main/deployed/preprod/references.json | Preprod refs (order `8c98f053…`, authen `c429b8ee…`, pool `9f30b1c3…`, batching `b0a6c551…`) + reference CBOR | Preprod adapter testing |
| https://github.com/minswap/minswap-dex-v2/tree/main/audit-report | Certik + Anastasia Labs audits | Read before relying on any behavior |
| Example txs (cardanoscan.io, listed in README) | DEX init `22a2ae40…`, pool creation `3167ca40…`, batching `a544364a…`, SwapExactIn `a0fc29c9…`, Limit `bd824cdf…`, Stop `18f9f12d…`, OCO `c76594de…`, Withdraw `5313373a…`, cancels `ca11ebac…`/`ce350ae5…` | Golden fixtures for CI encoding tests |

**Key mainnet constants** (also in SPEC §6.3 / RESEARCH §10.6): order script `c3e28c36…c4c`, pool script `ea07b733…de6b`, factory `7bc5fbd4…730`, global setting / LP policy `f5808c2c…6b4c`, pool-creation address `addr1z84q0denmyep98…`, batching stake `stake17y02a946720…`, expired-cancel stake `stake178ytpnrpxax5…`.

---

## 2. Cardano protocol — CIPs & Dijkstra era

| Link | What it is | Why we need it |
|---|---|---|
| https://cips.cardano.org/cip/CIP-0112 | Guard/Observe scripts (Proposed, upd. 2026-06-04) | PV-906 future policy hooks |
| https://cips.cardano.org/cip/CIP-0118 | Nested transactions (Proposed, upd. 2026-10-13) | PV-905 Babel fees/sponsorship; V4-only rules |
| https://cips.cardano.org/cip/CIP-0159 | Account addresses (Proposed, upd. 2026-12-15) | PV-907 intervals/treasury; zero-withdrawal semantics change hits our withdraw-zero adapter |
| https://cips.cardano.org/cip/CIP-0164 | Linear Leios (Proposed, upd. 2026-12-08) | Throughput; mempool FIFO unchanged |
| https://cips.cardano.org/cip/CIP-0167 | Remove isValid (Proposed, upd. 2026-09-15) | SDK serializer era handling |
| https://cips.cardano.org/cip/CIP-0113 | Programmable tokens (LIVE mainnet 2026-10-07) | PV-908 interop; shared withdraw-zero pattern |
| https://cips.cardano.org/cip/CIP-0183 | Fee-based mempool priority (proposed, not adopted) | Contention mechanics stay FIFO until adopted |
| https://cardanoupgrades.docs.intersectmbo.org/dijkstra-era-upgrade/dijkstra-upgrade-overview/plutusv4-script-context | PlutusV4 context spec | **Redeemer array-form removal** — critical SDK serializer fact |
| https://cardanoupgrades.docs.intersectmbo.org/general/hard-fork-working-group-meeting-minutes/ | HF working-group minutes (2026-12-03/08/15 read) | Era timeline, CIP-159 griefing fix, Blockfrost status |
| https://cardano.org/roadmap | Official upgrade roadmap | Dijkstra phase timing (PV12 Q4 2026 code-complete; Peras Q2 2027) |
| https://cardanofoundation.org/blog/programmable-tokens-cardano-mainnet | CIP-0113 launch post | Mainnet-live confirmation + ecosystem support |
| https://github.com/IntersectMBO/cardano-ledger/issues/6329 | Withdraw-zero dust-griefing issue | Context for CIP-159 fix |
| https://github.com/cardano-foundation/CIPs/pull/1367 | Zero-withdrawal fix PR (merged 2026-12-15) | Semantics change our adapter must re-verify |
| https://updates.cardano.intersectmbo.org/2026-12-16-ledger/ | Ledger team update | Dijkstra HARDFORK rule, PlutusV4 cost model progress |
| https://updates.cardano.intersectmbo.org/2026-09-09-plutus-core/ | Plutus core update (linked from V4 page) | V4 context encoding work |

---

## 3. Agent-wallet platforms & policy engines (competitive prior art)

| Link | What it is | Why we need it |
|---|---|---|
| https://agenticfinancegraph.com/best-ai-agent-wallet-and-payment-providers-compared-2026 | 13-provider matrix (custody × enforcement) | The competitive frame for RESEARCH §1–2 |
| https://agenticfinancegraph.com/how-to-connect-an-ai-agent-to-a-web3-wallet-guide | 5-layer build order + 10-point checklist | Checklist adopted as spec requirements (RESEARCH §4) |
| https://agenticfinancegraph.com/ai-agents-idle-usdc-yield-erc-4626-vaults | Agent treasury/yield reality + IXS vault | Demand honesty data; ERC-4626 lesson |
| https://agenticfinancegraph.com/ai-agent-wallet-security-checklist | Security checklist | Threat-model input |
| https://github.com/coinbase/agentkit | Most-used agent SDK | **Their risk section admits: no spend caps/allowlists/HITL — our thesis validated** |
| https://docs.turnkey.com/features/policies/overview | Turnkey policy language | Default-deny + consensus + condition shape → our datums |
| https://docs.turnkey.com/features/policies/language.md | Policy language reference | Expression semantics to mirror |
| https://www.alchemy.com/docs/wallets/reference/wallet-apis-session-keys | Session-keys API | 8 permission types ↔ AllowanceDatum fields |
| https://github.com/alchemyplatform/modular-account | ERC-6900 Modular Account v2 (GPL-3.0) | On-chain enforcement reference implementation |
| https://safefoundation.org/blog/the-new-ai-agent-economy-will-run-on-smart-accounts | Safe on agents (2023 data, dated) | On-chain module precedent |
| https://www.cloudflare.com/press/press-releases/2026/cloudflare-gives-ai-agents-an-identity-and-a-wallet/ | Cloudflare wallets (2026-08-04) | Account+Virtual Wallets = vault+allowances pattern |
| https://eips.ethereum.org/EIPS/eip-8004 | Trustless Agents registries | Identity/reputation/validation standard; PV-807 interop |
| https://github.com/ethereum/EIPs/blob/master/EIPS/eip-7702.md | EIP-7702 | Delegation semantics; "delegation ≠ custody transfer" |
| https://github.com/trustwallet/tw-agent-skills | TWAK (MIT) | Open-source agent-skills packaging example |
| https://github.com/LedgerHQ/device-sdk-ts | Ledger device SDK | Human-confirmation model |
| https://systemsoversignals.com/projects/agentic-payments-ecosystem-map | Agentic payments ecosystem map | Kite/Openfort/Payman/Visa entries |
| https://github.com/gendo-cash/gendo | Gendo repo (Apache-2.0) | Closest prior art — AP-only MVP |
| https://github.com/gendo-cash/gendo/blob/master/docs/DEFI_SPIKE.md | **Gendo DeFi spike (reviewed 2026-10-05)** | Protocol matrix, adapter architecture, Minswap rules, 19 threat edges, preprod verifications, slice estimates — we adopt with attribution |
| https://www.gendo.cash/ | Gendo consumer site | Their pivot (burner wallet + undo) — competitive intel |
| https://github.com/IamHarrie-Labs/beni | Beni repo | Guardrails prior art; thread-token idea (E23); MCP-test standard |
| https://usebeni.xyz/ | Beni mainnet app | Live guardrails reference |
| https://github.com/Anastasia-Labs/aiken-design-patterns | Aiken patterns library (v1.8.0, active) | Don't rebuild indexer/linked-list primitives; DRY |
| https://github.com/cardananium/cquisitor | CBOR/decode library (40★) | Possible decode dependency |
| https://github.com/cardananium/cardano-debug-mcp | Deep script-debug MCP | Complementary positioning (tx-doctor README) |
| https://github.com/cauu/utxray | Agent-first contract quality gate (Rust, stale) | Prior art; distribution lesson |

---

## 4. Standards & rails

| Link | What it is | Why we need it |
|---|---|---|
| https://github.com/x402-foundation/x402 | x402 protocol repo (Apache-2.0) | Scheme specs, packages, facilitator models |
| https://docs.x402.org/schemes/batch-settlement | Batch-settlement scheme | PV-901 session-mode design reference |
| https://github.com/x402-foundation/x402/blob/main/specs/schemes/batch-settlement/scheme_batch_settlement_evm.md | EVM batch-settlement spec (v1.1, 2026-10-06) | Channel lifecycle to adapt for Cardano |
| https://x402.org/ | x402 Foundation (Linux Foundation) | Governance; membership |
| https://solana.com/payment-channels | Solana payment channels | "Authorize once, settle once" benchmark (100K channels/203s) |
| https://github.com/solana-foundation/payment-channels | Channels program | Implementation reference for PV-901 |
| https://solana.com/developers/docs/payments/agentic-payments/x402 | x402 V2 on Solana | V2 header/format reference |
| https://pay.sh/ | x402 directory | Discovery listing |
| https://www.x402scan.com/ | x402 explorer | Payment receipts |
| https://eips.ethereum.org/EIPS/eip-4626 | ERC-4626 vault standard | PV-904 vault-standard contribution reference |

---

## 5. Cardano agent stack

| Link | What it is | Why we need it |
|---|---|---|
| https://github.com/cardano-foundation/cardano-x402-facilitator | CF facilitator (Java 21; 3 transfer methods) | **`script` method = the hook for vault-backed x402 payments**; status: not yet mainnet |
| https://github.com/cardano-foundation/cardano-x402-facilitator/blob/main/docs/api.md | API + error codes | Integration contract |
| https://github.com/cardano-foundation/cardano-x402-facilitator/blob/main/docs/architecture.md | Chain SPI, settlement state machine | Tri-state UTxO lesson |
| https://github.com/cardano-foundation/cardano-x402-facilitator/blob/main/deploy/README.md | Compose + Mithril + mainnet checklist | Self-host path |
| https://cardanofoundation.org/blog/how-to-add-cardano-x402-api | CF how-to (2026-12-10) | Min-ADA economics; facilitator URLs; TS/Python packages |
| https://x402.mainnet.cardanofoundation.org/ | Hosted facilitator (mainnet) | Free integration target |
| https://developers.cardano.org/x402 | Portal agentic-commerce page | Templates (Express/Next.js), demo repo, scheme docs |
| https://github.com/cardano-foundation/x402-cardano-demo | Full x402 demo | Recipe reference |
| https://developers.cardano.org/docs/developers/curriculum/dapps/ai-agents/overview | AI-agents curriculum ("agent proposes, you sign") | Portal-endorsed safety rule we embed |
| https://developers.cardano.org/docs/build/integrate/ai-agents/masumi | Masumi portal page | Integration seam |
| https://masumi.network/dev/masumi/documentation | Masumi docs intro | Node architecture |
| https://www.masumi.network/dev/masumi/core-concepts/payments | MIP-003 escrow lifecycle | Complementary-layer design |
| https://masumi.network/x402 | Masumi×x402 | Escrow-as-x402-method |
| https://projectcatalyst.io/funds/14/cardano-use-cases-partners-and-products/masumi-ai-agent-network-20-by-serviceplan-group | Masumi funding (900K ADA, 699K distributed) | Competitive funding intel |
| https://github.com/cardano-foundation/cardano-dev-skills | CF Dev Skills (Claude/Codex) | **Our distribution path: submit skill + doc source** |
| https://developers.cardano.org/tools | Builder Tools catalog (120 tools) | Listing target; gap verification |
| https://www.nmkr.io/clients/nmkr-x-masumi | NMKR×Masumi case study | Ecosystem distribution pattern |

---

## 6. Agent economies & demand data (honest-numbers sources)

| Link | What it is | Why we need it |
|---|---|---|
| https://committees.docs.intersectmbo.org/intersect-growth-marketing-committee/articles/ai-on-cardano | **Intersect's own agent-activity report** | Masumi ~9 tx/day, affiliated wallets, 1:60,000 vs x402 — the demand caveat |
| https://olas.network/agent-economies/mech + /mech-marketplace | Olas Mech (15.16M A2A txs, 2026-12-18) | Largest agent economy benchmark |
| https://stack.olas.network/mech-client | Mech client docs | On-chain deposit + HTTP delivery pattern |
| https://aspern.org/agent-revenue | Agent-economy live evidence | Virtuals −77%/30d; x402 farming stats; Cardano 17,933 escrows/154 open |
| https://satohub.ai/agent-economy | ERC-8004 registrations + x402 throughput | Cross-chain adoption data |
| https://agenteconomy.to/masumi | Masumi escrow tracker | Third-party Masumi measurement |
| https://defillama.com/chain/cardano | Cardano DeFi TVL/fees (2026-12-18) | $36M TVL baseline for KPI framing |
| https://cardano-foundation.github.io/state-of-the-developer-ecosystem | 2025 developer survey | Audience size (~15–30k devs) |
| https://devsurvey.cardano.org/ | 2026 survey (open) | Future data point |

---

## 7. Cardano ecosystem, DX & governance

| Link | What it is | Why we need it |
|---|---|---|
| https://developers.cardano.org/docs/developers/onboarding/what-to-build/overview | **"What to build" — AlphaGrowth audit open spaces** | §2.20 + §2.15 = our official gap citation |
| https://ipfs.io/ipfs/bafybeibw2hkvqy7bjb3j2rvirhexgf42prquwm4ci4qpcjk2zox7n3axpa | AlphaGrowth audit (Sept 2026, IPFS) | Primary audit (extraction failed Dec 19 — retry later) |
| https://github.com/IntersectMBO/developer-experience/issues/200 | DX audit (P0 gaps) | Concurrency/debugging gaps context |
| https://github.com/IntersectMBO/developer-experience/pull/205 | Audit closure PR | Docs-only closure evidence |
| https://github.com/cardano-foundation/developer-portal/issues/1759 | Ecosystem DevEx 2026 initiatives | create-cardano-app + contracts-library initiatives |
| https://cardano.org/grants-funding | Official funding programs page | PRIME/treasury/accelerator entry point |
| https://web3grant.com/guides/cardano-funding | 2026 funding routes guide | Catalyst-paused status; PRIME mechanics |
| https://cardano.org/governance/treasury + /insights/treasury/ | Treasury rules + numbers | Withdrawal process (100K ADA deposit, 67% DRep) |
| https://admin-services.docs.intersectmbo.org/public-reporting/core-contracts | Intersect administered contracts | Maintainer/Tooling program wind-down evidence |
| https://orion.draperdragon.com/orion-fund-2026-report | Orion Fund 2026 report | VC path ($80M, 31 investments) |
| https://forum.cardano.org/t/cardano-foundation-faq-november-2026/158539 | CF FAQ (Nov 2026) | Origins hackathon results; stablecoin support |
| https://token2049.com/singapore/2049-origins | Origins hackathon | Event reference |
| https://intersectmbo.org/intersect-2026-a-year-in-review/ | Intersect 2026 review | Governance/treasury stats |
| https://cap.intersectmbo.org/#/detail/12 | CAP-12 constitution | Governance context |
| https://cardano.org/news/2026-12-04-intersect-weekly-update/ | Intersect weekly (Dec 4) | CAP-12 + Blockfrost + maintainer news |
| https://learncardano.io/podcasts/can-alphagrowth-fix-cardano-defi | AlphaGrowth interview (2026-06-26) | PRIME rationale |
| https://learncardano.io/podcasts/cardano-news-iog-hack-mastercard-bifrost-and-x402 | News podcast (2026-09-18) | Bifrost BTC bridge; PRIME RFP categories; Midgard/Plutus |
| https://forum.cardano.org/t/digest-december-09-…/158801 | Community digest (Dec 9) | Blockfrost dates; DX hackathon |

---

## 8. Toolchains & infrastructure (build dependencies)

| Link | What it is | Why we need it |
|---|---|---|
| https://aiken-lang.org/ | Aiken | Contract language; **PlutusV4 support in progress on roadmap** |
| https://github.com/aiken-lang/aiken/blob/main/CHANGELOG.md | Aiken changelog | Version pinning at build time |
| https://meshjs.dev/ | Mesh 2.x | Tx building/signing; TxEmulator |
| https://meshjs.dev/apis/txbuilder/testing | TxEmulator docs | Local evaluation before submission |
| https://github.com/scalus3/scalus | Scalus | In-memory ledger + Plutus eval (npm `scalus`) |
| https://devkit.yaci.xyz | Yaci DevKit | Local devnet for tests/burst demos |
| https://developers.cardano.org/tools/demeter/ | Demeter (TxPipe) | Blockfrost-compatible provider |
| https://developers.cardano.org/tools/koios/ | Koios | Keyless provider (tx-doctor default) |
| https://github.com/blinklabs-io/dingo | Dingo node + MCP | 21 read-only tools; evaluate_tx reference |
| https://opshin.org / pip opshin | OpShin | Second-language fixture option (contention-lab precedent) |
| https://github.com/input-output-hk/cardano-init | IOG scaffolder | Do-not-duplicate check (exists) |

---

## 9. Our own projects (reuse map)

| Link | What we reuse |
|---|---|
| https://github.com/AliDem1/cardano-tx-doctor | Provider abstraction (Koios/Demeter), verdict JSON, exit codes, min-ADA calibration, evaluate path |
| https://github.com/AliDem1/contention-lab | Yaci harness, Aiken fixture pipeline, Mesh patterns, CI + verdict/gate mode, `patterns` comparison |
| https://github.com/IntersectMBO/developer-experience | DX audit issue tracker (context) |

---

## Maintenance rule

When the build touches any resource above (or adds a new one), update this file in the same commit: URL + one-line "why". Stale links get removed, not left to rot.