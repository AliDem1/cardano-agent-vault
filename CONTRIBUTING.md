# Contributing

## Setup

```bash
npm install                 # Node >= 22 required (engines)
npm run contracts:build     # Aiken blueprint (requires the pinned aiken via devDependency)
npm run verify              # everything CI runs
```

Read [AGENTS.md](AGENTS.md) first — it holds the encoding invariants that are easy to get wrong and expensive to discover (Bool-as-Constr, the Option inversion, wire-format field order).

## Rules of the road

1. **Field order in `contracts/lib/types.ak` and `minswap_types.ak` is the wire format.** Never reorder. New fields append at the end. Any schema change ⇒ update the SDK mirror (`sdk/src/types.ts` + `jsonio.ts`) + ALL fixtures ⇒ regenerate wire vectors (`cd sdk && node --import tsx scripts/gen-vectors.mts`) ⇒ `aiken check` green ⇒ bump the version + CHANGELOG ⇒ note the audit-scope diff in `docs/AUDIT_SCOPE.md` — all in one commit.
2. **A rule change lands twice**: the Aiken logic (`vault_logic.ak` / `minswap_rules.ak`) AND its TS mirror (`sdk/src/limits.ts` etc.), each with tests. The on-chain validator is the enforcer; offline checks are advisory mirrors — they must never disagree.
3. **Deny-by-default**: new checks reject on missing/unknown/foreign data. Never "allow unless X" for anything touching value.
4. **No owner-key code paths** anywhere in `signer/`, `cli/`, or `mcp/` — agent keys only, by design.
5. **Generated files are never hand-edited** (`contracts/lib/wire_vectors.test.ak`). CI fails on drift.
6. **Exit codes** (CLI): 0 pass · 1 findings/verdict fail · 2 tool error. `--json` on every command; stable contracts.
7. Tests: `node --import tsx --test` (no vitest). Contracts: `aiken check`. Typecheck: `tsc --noEmit` per workspace.
8. Commits: docs-only ⇒ `[skip ci]`. Keep commits focused; the repo history is part of the audit trail.

## Where things live

| Change | Files |
|---|---|
| Vault rules | `contracts/lib/vault_logic.ak` + `contracts/lib/vault_logic.test.ak` + mirror in `sdk/src/limits.ts` + `sdk/test/limits.test.ts` |
| Adapter rules | `contracts/lib/minswap_rules.ak` + tests + `sdk/src/minswap.ts` |
| Datum schema | `contracts/lib/types.ak` + `sdk/src/types.ts` + regenerate vectors |
| Encoding/codec | `sdk/src/cbor.ts` (+ golden vectors in `sdk/test/cbor.test.ts`) — changes require `docs/VERIFIED_API_FACTS.md` updates |
| Agent surface | `mcp/src/server.ts` + `cli/src/index.ts` |

## Pre-PR checklist

- [ ] `npm run verify` green (contracts 111 · sdk 76 · cli 23 · mcp 8 · signer 8 — or more)
- [ ] Wire vectors regenerated + no diff (or intentional diff documented)
- [ ] New threat edges recorded in `docs/THREAT_MODEL.md` with a test-or-reason disposition
- [ ] Docs updated (SPEC/AGENTS/README as relevant)