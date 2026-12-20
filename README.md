# cardano-agent-vault

[![CI](https://github.com/AliDem1/cardano-agent-vault/actions/workflows/ci.yml/badge.svg)](https://github.com/AliDem1/cardano-agent-vault/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/AliDem1/cardano-agent-vault)](https://github.com/AliDem1/cardano-agent-vault/releases)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

> On-chain bounded-permission vaults for AI agents (and teams) doing DeFi on Cardano.
> The owner keeps the keys and a kill switch; the agent gets scoped allowances; **the ledger — not a server — rejects everything outside the rules.**

**Status: SLICE-1 BUILT & OFFLINE-VERIFIED** (2026-12-19) — contracts + offline SDK/CLI/MCP/signer complete; on-chain wiring (devnet E2E → preprod → audit → mainnet) is the documented next milestone. See [SPEC.md](SPEC.md) §14.

## What this is

AI agents can already *pay* for things on Cardano (x402, Masumi) — nobody has shipped **bounded DeFi execution**: agents trading within limits enforced on-chain. That's the official open space (developer portal §2.20, AlphaGrowth audit Sept 2026) and a live PRIME funding category ("agentic infrastructure").

- **Owner:** funds a vault, grants each agent an *allowance* (per-tx + window caps, pool/asset allowlists, fee cap, expiry), can pause/revoke/co-sign.
- **Agent:** holds only a scoped allowance key; checks budgets offline, builds Minswap V2 orders, executes in-bounds — or requests escalation.
- **Ledger:** every rule is a validator check. A stolen, buggy, or prompt-injected agent key loses at most the allowance. No server in the trust path.

## Verified status (all measured, nothing assumed)

| Layer | Evidence |
|---|---|
| Contracts (Aiken 1.1.24 / Plutus V3 / Conway) | **126/126 tests** — 61 vault rule-matrix (incl. E30 config-authenticity attack regressions + mutation-battery closure), 39 adapter placement rules (incl. all-11-variant mirror round-trip), 7 encoding-convention, **4 TS↔Aiken wire vectors**, **15 differential tests** (generated; 14 mirror↔chain verdict checks + 1 builder-legality proof that SDK-built order datums pass the adapter) |
| Wire compatibility | TS-encoded datums decode through Aiken's **generated on-chain deserializer** to field-identical values (allowance, config, full Minswap order datum, redeemer) |
| **Real-chain verification (OQ-2)** | **451/486 real mainnet Minswap V2 order datums decode field-identically + re-encode byte-identically** (5 step variants, 2 canceller types, expiry Some/None); 35 structurally foreign datums **fail closed**. Re-run: `scripts/verify-minswap-real-datums.mjs` |
| SDK (TS) | **77/77 tests** — hand-rolled Plutus-Data CBOR codec pinned against Aiken golden vectors + CSL cross-checks + fuzz/boundary tests; datum codec, limit mirror, Minswap builder + AMM formula, jsonio round-trips, mocked-Koios provider tests, **domain fuzz (garbage/flip/truncation → clean-reject-or-stable)**, **end-to-end owner→agent flow** |
| CLI (`cav`) | **23/23 tests** — offline-first, `--json`, exit codes 0/1/2 (sibling convention), **crash-resistance fuzz (bad input never leaks a stack trace)** |
| MCP server | **8/8 tests** — real-client handshake (InMemoryTransport), 4 tools, current `McpServer` API; **survives malformed JSON-RPC** |
| Signer | **8/8 tests** — ed25519 primitives, 0600 storage, integrity + role validation, **CLI-key interop**, **key-file corruption rejection** |
| Encoding ground truth | **Bool = Constr(1/0,[]) — NOT f4/f5**; Aiken Option inverted (Some=Constr 0); compact constr tags (alt<7 → 121+alt; else 1280+alt−7) — all verified against CSL + Aiken, documented in [docs/VERIFIED_API_FACTS.md](docs/VERIFIED_API_FACTS.md) |

## Quickstart

No npm registry needed — everything builds from source (`npm` here is only the local dev toolchain; Node ≥ 22):

```bash
npm install
npm run contracts:build          # Aiken blueprint (plutus.json)
npm run verify                   # contracts + typecheck + all workspace tests

# CLI (offline)
npm run dev -w cli -- blueprint-info --json
# (after `npm run build`, the `cav` bin is also on PATH: node_modules/.bin/cav)
npm run dev -w cli -- build-order --pool-policy 0a11c3 --pool-name 0bee --amount 100 \
  --reserves-in 1000 --reserves-out 2000 --canceller dd --vault-script 11 \
  --max-batcher-fee 2000000 --expiry 1500 --max-tip 500000 --json

# DCA bot example (offline planner — no keys, no network)
node --import tsx examples/dca-bot/plan-bot.mjs --ticks 3

# MCP server (stdio) for Claude Code / Cursor / LM Studio
npm run dev -w mcp --   # see examples/dca-bot/README.md for client config
```

## Architecture

```
owner (CLI / wallet)          agent (AI runtime)
   │  create/fund/grant/pause      │  MCP (stdio, local)
   ▼                               ▼
┌─────────────────────────────────────────────┐
│ sdk (TS): datum codec · offline limits ·    │
│ Minswap order builder · read-only provider  │
└──────────────┬──────────────────────────────┘
               │ (on-chain milestone: build+sign+submit)
               ▼
        Cardano ledger  ◄── vault core validator (Aiken, Plutus V3)
               │            ◄── Minswap V2 adapter (place-only, Slice-1)
               ▼
        Minswap V2 batcher ──► orders execute in bursts
               │
        proceeds/refunds ──► vault address (treasury; owner sweep)
```

Safety invariants (full list: SPEC §5): the vault owns every position the agent opens · outflow accounting is exact per asset · proceeds never restore headroom (turnover budget) · claim ≠ spend · vault address stable · fail closed · any server affects liveness, never custody.

## Repository map

```
contracts/          Aiken: vault core, Minswap adapter, 126 tests, wire vectors
sdk/                TypeScript SDK (codec, types, limits, builder, provider)
cli/                `cav` — offline-first owner/agent CLI
mcp/                MCP server (4 tools, stdio)
signer/             agent-key primitives (ed25519, 0600 storage)
examples/dca-bot/   offline strategy planner + MCP wiring recipe
scripts/            verify-minswap-real-datums.mjs — OQ-2 real-datum audit evidence
docs/               VERIFIED_API_FACTS · THREAT_MODEL · AUDIT_SCOPE
SPEC.md             what we build & why (source of truth)
RESEARCH.md         competitive/ecosystem evidence (sourced + dated)
RESOURCES.md        complete link log for the build
```

## Roadmap (summary — details in SPEC.md §14)

1. **Phase 0 (next):** PRIME RFP submission (category: agentic infrastructure) — the demand test.
2. **On-chain milestone:** transaction build/sign/submit wiring → Yaci devnet E2E (vault lifecycle) → OQ-2 real-datum verification → preprod attack replays + budget measurement.
3. **Audit gate:** independent audit of core + adapter — **hard gate: no mainnet value before pass.**
4. **Slice 2/3:** order cancellation, LP positions, tagged claims; then sharding, Babel fees, guard scripts, x402 sessions (PV-8xx/9xx).

## Positioning

Complements, doesn't compete: Masumi (agent payments/identity), x402 (payment transport), Gendo (consumer burner-wallet MVP — DeFi explicitly "roadmap"), Beni (simple guardrails, dormant). We ship the bounded-**DeFi**-execution layer nobody has shipped, with machine-checkable safety evidence.

## Sibling projects

- [cardano-tx-doctor](https://github.com/AliDem1/cardano-tx-doctor) — transaction verdicts & fix triage (reused for verification patterns)
- [contention-lab](https://github.com/AliDem1/contention-lab) — devnet contention measurement (reused harness + CI patterns)

## License

MIT — see [LICENSE](LICENSE).