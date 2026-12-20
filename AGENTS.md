# AGENTS.md — operating guide for AI agents (and humans)

**cardano-agent-vault** = on-chain bounded-permission vaults for AI agents doing DeFi on Cardano. Design: [SPEC.md](SPEC.md). Evidence: [RESEARCH.md](RESEARCH.md) + [docs/](docs/). **Read docs/VERIFIED_API_FACTS.md before touching ANY encoding or contract code** — it holds empirically-verified ground truth that cost real debugging time to establish.

## Repo map

```
contracts/                 Aiken project (compiler v1.1.24, stdlib v4.0.0, Plutus V3)
  lib/types.ak             datum/redeemer schema — FIELD ORDER = WIRE FORMAT
  lib/vault_logic.ak       pure rule functions (validator is a thin shell)
  lib/minswap_types.ak     Minswap V2 mirror types (source: minswap-dex-v2@c3293ad types.ak)
  lib/minswap_rules.ak     adapter rules (pure) — validators/minswap_adapter.ak is the shell
  lib/*.test.ak            126 tests incl. encoding conventions + wire vectors + E30 attack regressions + differential mirror↔chain
  lib/wire_vectors.test.ak GENERATED — regenerate, never hand-edit (see below)
  lib/differential.test.ak GENERATED — mirror↔chain verdict tests; regenerate, never hand-edit
sdk/src/                   cbor.ts (codec) · constr.ts (internal wire primitives) · types.ts · minswap.ts · limits.ts · jsonio.ts · providers/koios.ts
sdk/scripts/gen-vectors.mts  regenerates contracts/lib/wire_vectors.test.ak from SDK fixtures
scripts/gen-differential-tests.mts  regenerates contracts/lib/differential.test.ak (mirror verdicts vs chain)
cli/src/index.ts           `cav` CLI (offline-first; exit 0 pass / 1 findings / 2 error)
mcp/src/server.ts          MCP server (stdio; 4 tools)
signer/src/keys.ts         ed25519 primitives (agent keys ONLY — owner keys never live here)
examples/dca-bot/          offline planner + MCP wiring recipe
scripts/                   verify-minswap-real-datums.mjs — OQ-2 real-datum audit evidence (live/offline)
```

## Local dev loop

```bash
npm install
npm run contracts:check        # aiken check (126 tests) — fast, offline
npm run contracts:build        # plutus.json blueprint
npm run build --workspaces --if-present    # BEFORE typecheck: cli/mcp type resolution
npm run typecheck --workspaces --if-present   # needs sdk/dist types (root build is topological)
npm test --workspaces --if-present   # sdk 77 · cli 23 · mcp 8 · signer 8
node --import tsx examples/dca-bot/plan-bot.mjs --ticks 3   # example smoke
```

**Workspace resolution:** cli/mcp import `cardano-agent-vault-sdk` — tests/dev runs need `--conditions=development` (wired into the package scripts; the sdk `exports` map points `development` → `src/index.ts`). **tsc resolves via the `types` condition → `sdk/dist/index.d.ts`**, so `build` must run before `typecheck` (root `build`/`verify`/CI are ordered correctly — a fresh-clone CI simulation caught the wrong order in 0.3.4). Per-workspace builds require dependencies built first; use the root scripts.

## Wire-vector regeneration (important)

After ANY change to sdk datum encoders or contracts/lib/types.ak or minswap_types.ak:

```bash
cd sdk && node --import tsx scripts/gen-vectors.mts
cd ../contracts && aiken check     # must stay 126/126 — green == TS bytes decode on-chain
```

The generated file asserts TS-encoded fixtures decode through Aiken's **generated typed deserializer** (the on-chain path) to field-identical values. CI re-runs the generator and fails on diff (drift guard).

## Hard-won invariants (do not re-litigate without evidence)

1. **Bool is Constr-encoded**: True = `d87a80`, False = `d87980`. CBOR `f4/f5` are NEVER Plutus Data — Aiken's `cbor.deserialise` rejects major type 7 outright. Emitting f4/f5 silently corrupts every datum containing a bool.
2. **Aiken Option is inverted vs Haskell**: Some = Constr(0,[x]), None = Constr(1,[]). Ledger-standard None (`d87980`) is rejected by Aiken's typed deserializer.
3. **Compact constr tags**: alt 0–6 → tags 121–127; alt ≥ 7 → 1280+(alt−7). The tag carries the alternative — there is no separate alt element.
4. **Tuples serialize as CBOR lists** (indefinite arrays). Encoding a tuple as a constructor permanently locks funds (observed on Minswap preprod, ~18 tADA).
5. **Field order in .ak types = CBOR field order = wire format.** Reordering a field is a breaking change requiring new golden vectors + audit-scope diff.
6. **ADA asset convention**: policyId = assetName = empty bytes (`assetKeyHex` → `"."`). Always use the SDK's `ADA_KEY`.
7. **`<>` is NOT ByteArray concatenation in Aiken** (parses as comparison) — use structured records (`AssetKey`).
8. **Aiken fn generics `<A>` don't parse** — use concrete types. Prelude has its own `Value` — always `use cardano/assets.{Value}` explicitly.
9. **Aiken local module imports are by BASE NAME** (`use types.{...}`), constructors must be imported explicitly, multi-statement `when` branches need `{ }`, single-variant `when` must NOT have a `_` clause.
10. **Recursion base cases**: `all_orders_valid` once rejected every happy path because `[] -> False` applied to the recursive tail too. The ≥1 requirement lives ONLY at the top level. Every recursion needs an explicit tail-accepts-empty check.
11. **Config authenticity (E30)**: outputs at a script address are FREE to create — a look-alike `Config` datum can be planted and referenced by anyone. Every path that reads config authenticates the tx's single reference input against the spent allowance's `config_ref = (tx_id, output_index)` pin (`config_pinned_ok`); owner actions are anchored to exactly one allowance INPUT. Never add a config reader that skips the pin; never anchor owner authority on anything but the pinned config + signatures.
12. **Blueprint `hash` is 28 bytes, not 32**: `blake2b-224(plutus_version_tag || compiledCode)` — the address credential itself (verified against pallas source; docs/VERIFIED_API_FACTS.md).
13. **blakejs returns Uint8Array** — use the SDK `toHex()`, NEVER `.toString("hex")` (Uint8Array ignores the argument and prints comma-separated decimals — cost one false "hash mismatch" alarm).
14. **Datum hash = blake2b-256(datum CBOR)** (32 bytes) — confirmed on real mainnet data, docs/VERIFIED_API_FACTS.md §OQ-2.
15. **Trigger-token preservation (E31)**: the trigger cycle bounds ADA *and* every non-ADA asset of the spent trigger (aggregate at adapter-address outputs ≥ trigger qty). Never relax `all_trigger_assets_preserved` — tokens escaping a token-bearing trigger bypass allowance caps entirely. ADA-only triggers (the norm) are unaffected.
16. **Test fixtures must match the tx**: the datum passed to `vault_spend` must EQUAL the allowance datum embedded in the tx inputs — a mismatch refuses via the input check and the test passes for the WRONG reason (false-reason `agent_spend_over_tx_cap`, found by the 0.3.15 mutation battery). Cap/window tests build the matching datum explicitly (see `agent_spend_over_window_cap`).
17. **Generated diff tests FREEZE mirror verdicts**: `differential.test.ak` bakes TS-mirror verdicts in at generation time — a live mutation of `sdk/src/*` CANNOT flip them. Mirror logic needs LIVE sdk tests; the `boundary exactness` test (limits.test.ts) is the guard pinning cap/fee/window `<=` parity against the chain.

## Verification model

- **Bin linking**: npm creates `.bin` symlinks at INSTALL time and SILENTLY SKIPS bin targets that don't exist yet — it never re-links them later. Pointing `bin` at `dist/index.js` therefore never links on a fresh clone (install runs before build) → `smoke:bin` exits 127 (found by the fresh-clone sim against pushed v0.3.19 — CI went red). Fix: the committed exec-bit launcher `cli/bin/cav.js` (clean error + exit 2 when `dist/` is missing). Pinned by `smoke:bin` in verify + CI.
- **Toolchain pin**: the compiler MUST be Aiken **1.1.24** (workspace devDependency → `node_modules/.bin/aiken`; npm scripts resolve it automatically). A stale global install earlier on PATH (observed: `~/.aiken/bin/aiken` v1.1.19) fails `aiken check` with a **silent exit 1 and no error output** — if check exits nonzero with no diagnostics, run `aiken --version` first.
- **CI is the source of truth** (offline suites only): contracts check/build → wire-vector + differential drift guards → build → CLI bin smoke (`smoke:bin`: `cav --version` proves the bin link + launcher + workspace resolution) → typecheck (src + test) → workspace tests. **`npm run verify` runs the same checks locally** (it calls `npm run drift` for the two generated-file guards), so what passes locally passes in CI. Live suites (devnet/preprod) run locally/by milestone — they need infrastructure and rate-limited endpoints.
- Docs-only pushes: `[skip ci]` in the commit message.
- **Never hand-type generated files.** Regenerate wire vectors with the script; re-read after any push-based file update and verify blob SHA == `git hash-object`.

## Safety rails for agents working in this repo

- This codebase handles **key material and fund-moving logic**. Never add owner-key handling to `signer/` (agent keys only, by design). Never weaken a deny-by-default rule to make a test pass — fix the test or the datum, not the rule.
- **Datum schema changes are wire-format changes** (0.2.0 added `AllowanceDatum.config_ref`): update `types.ak` + SDK `types.ts`/`jsonio.ts` + ALL fixtures + regenerate wire vectors + bump the version + CHANGELOG entry, in one commit.
- The on-chain validator is the only enforcer; offline checks (sdk/limits.ts, CLI, MCP) are advisory mirrors. Any rule change must land in BOTH the Aiken logic and its TS mirror, with tests on each side.
- No mainnet deployment of anything until the audit gate (SPEC §10) passes.