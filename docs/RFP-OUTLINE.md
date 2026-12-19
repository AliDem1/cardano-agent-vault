# PRIME RFP Outline — cardano-agent-vault (Phase 0 demand test)

**Category:** Agentic infrastructure (Cardano PRIME, AlphaGrowth — rolling RFPs; KPI guide: $1 grant → $50 sustained TVL).
**Status:** outline for submission — not yet submitted.

## Problem

AI agents can already pay for services on Cardano (x402 scheme live, CF facilitator, Masumi escrow/identity), but **nothing lets agents safely execute DeFi**. The developer portal's own audit lists "Agents that use DeFi under bounded key permissions" as an open space (§2.20) and "Smart accounts with spending policies" (§2.15). Prompt-injection losses are documented industry-wide (e.g. ~$174K, May 2026); existing Cardano projects cover payments (Masumi), simple guardrails (Beni — dormant), or accounts-payable vaults (Gendo — DeFi explicitly "roadmap, not a guarantee").

## Solution

On-chain bounded-permission vaults: owners grant agents scoped allowances (per-tx + window caps, pool/asset allowlists, fee cap, expiry); the **ledger** enforces every bound — no server in the trust path. Slice-1 ships Minswap V2 swap execution inside grants, with a full offline verification toolchain (SDK/CLI/MCP/signer) and machine-checkable safety evidence.

## What's already built (de-risking evidence for reviewers)

- Contracts: 106/106 tests (rule matrix, placement rules, encoding conventions, E30 attack regressions, all-variant mirror round-trips, **TS↔Aiken wire vectors** proving the off-chain encoder feeds the on-chain deserializer field-identical values).
- SDK/CLI/MCP/signer: 113/113 tests; encoding ground truth CSL-cross-verified (Bool-as-Constr, Option inversion, compact constr tags — documented in repo).
- Threat register E1–E31 with per-edge test-or-reason dispositions; audit scope defined.

## Milestones (proposal skeleton)

| # | Milestone | Deliverable | Gate |
|---|---|---|---|
| M1 | Devnet E2E | Yaci devnet: vault lifecycle (grant → in-bounds spend → cap-denied replay → pause → revoke → sweep), burst test via contention-lab harness | CI-green reproducible demo |
| M2 | Real-datum verification (OQ-2) + validity-unit probe (OQ-3) | Structural check vs live Minswap datums; unit pinned | preprod order executes end-to-end |
| M3 | Preprod hardening | Attack replays (E-edges), budget measurement (≤60% tx limits), Slice-2 cancellation | reports/ artifacts |
| M4 | Independent audit | Audit of vault core + Minswap adapter | **hard gate: no mainnet value before pass** |
| M5 | Mainnet pilot | Owner pilot vaults + 2–3 agent strategies live (DCA, rebalancer) | measured volume inside bounds |
| M6 | Slice-3 + standards | LP positions, tagged claims, allowance-token auth; eUTxO vault-standard contribution (PV-904) | community adoption signals |

## KPIs (PRIME-aligned)

1. On-chain volume routed inside bounded vaults (trackable via allowance tokens + tagged proceeds) — the $-per-grant metric.
2. Active allowances + cap utilization.
3. Out-of-bounds rejection rate (the safety metric — the bounds ARE the product).
4. Open-source adoption: portal listing, Dev Skills inclusion, downstream integrations.

## Audit plan

Per-slice audit-scope diffs (docs/AUDIT_SCOPE.md); adapters audited individually; deny-by-default + wire-vector evidence bundled; auditor entry points documented.

## Risks & mitigations

| Risk | Mitigation |
|---|---|
| Demand timing (agent activity near-zero on Cardano today — Intersect's own data) | PRIME RFP IS the demand test; primitive doubles as §2.15 teams/DAO market; honest KPI framing |
| Competitor ships first (Gendo spike, Masumi adapters) | Already-designed-but-unshipped; our edge = shipped adapter + verification evidence + audit posture; complementary positioning (PV-807 Masumi interop) |
| min-ADA economics limit small trades | Target ≥$10 trade sizes; x402 session mode (PV-901) later |
| Audit cost | Tight slice scope; per-adapter audits; milestone-gated |

## Ask

Funding for M1–M5 (devnet→preprod→audit→pilot) at PRIME's agentic-infrastructure rate; the repo is public and MIT — every dollar maps to a measurable artifact in `reports/`.