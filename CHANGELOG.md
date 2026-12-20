# Changelog

All notable changes to this project. Format follows Keep-a-Changelog; the repo history is part of the audit trail.

## [0.3.20] — 2026-12-20 (cav bin LINKING fix — committed launcher; fresh-clone CI red → green)

- **Fixed (root cause; found by the fresh-clone sim against pushed v0.3.19 —
  its CI went red at the new smoke step)**: npm creates `node_modules/.bin`
  symlinks at INSTALL time and **silently skips bin targets that do not
  exist yet** — it never re-links them later. v0.3.19 pointed `bin` at
  `dist/index.js`; a fresh clone runs `npm install` BEFORE `npm run build`,
  so `.bin/cav` was never created → `smoke:bin` exited 127. The local repo
  masked this (stale link from an install when dist already existed) —
  exactly the class of bug fresh-clone sims exist to catch.
- **Fix**: committed exec-bit launcher `cli/bin/cav.js` (git stores the
  exec bit; the link is therefore always created at install). It defers to
  `dist/index.js` at run time and prints a clean error + exit 2 when the
  build hasn't run (verified live). `bin` → `bin/cav.js`; `files` += `bin`;
  the 0.3.19 `postbuild` chmod is REMOVED (dead mechanism — the launcher
  imports dist, so the dist exec bit is irrelevant). `npm pack` includes the
  launcher ✓.
- AGENTS.md gotcha rewritten with the real lesson (bin-linking semantics).
- Test counts unchanged (contracts 126 + TS 116 = 242); version 0.3.19 → 0.3.20.
- Evidence: local verify EXIT 0 (incl. `smoke:bin`); pre-push local clone sim
  green; fresh clone from GitHub + CI green on push (see the release notes).

## [0.3.19] — 2026-12-20 (battery 5 + the `cav` bin exec-bit fix — 61/61 mutations caught)

- **FIXED (real defect, found by live bin smoke)**: `node_modules/.bin/cav`
  died with "permission denied" — `tsc` emits `dist/index.js` **without the
  exec bit**, and npm only chmods the bin target at install time, so EVERY
  rebuild silently broke the shipped CLI entry point. Fix: cli `postbuild`
  chmods `dist/index.js` to 0755 (cross-platform via node). Pinned
  end-to-end: new `smoke:bin` script (`cav --version`) runs in local verify
  AND as a CI step after Build (local==CI invariant kept). Verified:
  `dist/index.js` 755, `cav --version` → 0.3.18…0.3.19, exit 0.
- **Battery 5 — 5 mutations**: continuation-address leg (the last untested
  `cont_ok` leg — new test `agent_spend_continuation_at_wrong_address_denied`
  flips it), accounting leg (flips 16 tests), empty-orders leg,
  reference-script ban, order-lookup field. **5/5 caught**; reverts
  byte-identical.
- **Cumulative mutation program: 61/61 caught** (58 chain + 3 TS mirror)
  across five batteries; 19 new tests + 1 false-reason fix total.
- **Live evidence this pass**: MCP server stdio session OUTSIDE the test
  harness (initialize → serverInfo v0.3.19, tools/list → 4 tools, tool call →
  valid envelope); OQ-2 real-datum re-run on live mainnet → `pass: true`
  (451/486 field-identical, 35 fail closed, 0 unstable, 0 throws);
  markdown link audit: 11/11 internal links resolve; `npm audit --omit=dev`:
  0 vulnerabilities.
- Counts: vault 60→**61**, contracts 125→**126**, grand total 241→**242**.
  Docs synced (README, AGENTS, CONTRIBUTING, AUDIT_SCOPE, RFP-OUTLINE, ci.yml).
- Version 0.3.18 → 0.3.19.

## [0.3.18] — 2026-12-20 (battery 4: owner-config + order-grant legs — 56/56 mutations caught)

Test-quality release — **no product-code changes** (rule files verified byte-identical after each of the 8 probes; `git restore` + `git diff --exit-code` per probe).

- **Battery 4 — 8 mutations**: config-threshold LOWER bound, owner
  distinctness, all_triggers registered-script leg, orders⇔trigger
  equivalence, per-order grant check, parameter/input datum-match leg,
  zero-batcher-fee leg, owner-action dispatch (all actions routed as Sweep).
  **8/8 caught** — each of the 4 new tests flips exactly its own mutation;
  the dispatch mutation flips 6 owner tests.
- **4 new tests**: `owner_update_config_duplicate_owners_denied`,
  `agent_spend_input_at_unregistered_script_denied`,
  `agent_spend_orders_without_grant_denied`,
  `agent_spend_parameter_datum_mismatch_refused`.
- **Stale generator note fixed**: the `zero_outflow` differential scenario's
  note still described the HISTORICAL mirror divergence ("mirror flags
  NONPOSITIVE") after the mirror was fixed to skip zero deltas. Note
  regenerated (verdict comments unchanged — the scenario is the parity probe:
  both sides ACCEPT). `differential.test.ak` diff = 1 note line.
- **Cumulative mutation program: 56/56 caught** (53 chain + 3 TS mirror)
  across four batteries; 18 new tests + 1 false-reason fix total.
- Complete file review this pass (cbor/domain-fuzz/jsonio/koios/minswap/types
  suites, both generators, cli test matrix, koios provider): no product bugs;
  every assertion meaningful (pinned goldens, hand-computed formula values,
  deterministic fuzz, exhaustive truncation sweeps). `npm audit --omit=dev`:
  0 vulnerabilities (dev-tree advisories = documented SECURITY.md state).
- Counts: vault 56→**60**, contracts 121→**125**, grand total 237→**241**.
  Docs synced (README, AGENTS, CONTRIBUTING, AUDIT_SCOPE, RFP-OUTLINE, ci.yml).
- Version 0.3.17 → 0.3.18.

## [0.3.17] — 2026-12-20 (battery 3: entry plumbing + forbidden-action legs — 48/48 mutations caught)

Test-quality release — **no product-code changes** (all rule files verified byte-identical after each of the 9 probes; `git restore` + `git diff --exit-code` per probe).

- **Battery 3 — 9 mutations** covering the last unprobed rules: trigger
  datum gate, trigger script-credential requirement, config-reference
  multiplicity, redeemer-dispatch cosign flag BOTH directions, owner-anchor
  multiplicity, and the three forbidden-action legs that had no fixtures
  (certificates, proposal procedures, votes). **9/9 caught** — the
  plain-agent-as-co-signed mutation flips 11 tests including every positive
  control and 5 differential twins.
- **5 new tests**: `agent_spend_with_certificate`,
  `agent_spend_with_proposal_procedure`, `agent_spend_with_vote` (minimal
  stdlib fixtures: `RetireStakePool`, `NicePoll`, `Vote.No`),
  `placement_trigger_at_non_script_address_refused`,
  `placement_trigger_reference_mismatch_refused`.
- **Cumulative mutation program: 48/48 caught** (45 chain + 3 TS mirror)
  across three batteries; 14 new tests + 1 false-reason fix total.
- Full-file review this pass (mcp/signer/e2e/key-integration tests,
  plan-bot example, real-datums script, all sdk/cli/mcp/signer sources,
  validators, schema files): no product bugs; `npm pack --dry-run` clean
  for all four workspaces (sdk 30.9 kB · cli 8.4 · mcp 6.4 · signer 4.0).
- Counts: vault 53→**56**, adapter 37→**39**, contracts 116→**121**, grand
  total 232→**237**. Docs synced (README, AGENTS, CONTRIBUTING,
  AUDIT_SCOPE, RFP-OUTLINE, ci.yml).
- Version 0.3.16 → 0.3.17.

## [0.3.16] — 2026-12-20 (mutation batteries complete: 39/39 caught; mirror-boundary parity pinned)

Test-quality release — **no product-code changes** (all rule files verified byte-identical after each of the 39 probes; `git restore` + `git diff --exit-code` per probe).

- **Second mutation battery**: 21 mutations covering every rule the first left
  unprobed — multiple-allowance inputs (vault + adapter), foreign inputs,
  mint, treasury donation, co-signed order refusal + owner threshold, owner
  threshold, config threshold UPPER bound, revoke multi-input, UpdateConfig
  output requirement, canceller hash + variant, refund receiver, step
  allowlist, expiry-required, order TTL, ADA≥batcher-fee — plus 3 TS-mirror
  off-by-ones (`limits.ts`). First run: 15/21 caught → **6 real coverage
  gaps**.
- **Gaps closed with 6 new tests**: `owner_update_config_threshold_above_owners_denied`,
  `owner_revoke_with_extra_inputs_denied`,
  `agent_spend_at_tx_cap_exact_boundary_accepted`,
  `agent_spend_window_cap_exact_boundary_accepted`,
  `placement_two_allowance_inputs_refused`, and the SDK `boundary exactness`
  test (== caps/fee pass clean; +1 flags TX_CAP/WINDOW_CAP/FEE).
- **Extended re-run**: added 3 chain-side boundary mutations (`<=`→`<` on
  tx cap / fee / window) — each flips both the new hand-written twin AND the
  pre-existing generated `diff_boundary_*` parity tests. Final: **39/39
  caught** (36 chain + 3 mirror).
- **Lesson recorded as AGENTS.md invariant #17**: generated differential
  tests FREEZE mirror verdicts at generation time — live TS-mirror mutations
  cannot flip them; mirror logic needs live sdk tests (the boundary test is
  that guard; it catches all three mirror off-by-ones).
- Counts: vault 49→**53**, adapter 36→**37**, contracts 111→**116**, sdk
  76→**77**, TS 115→**116**, grand total 226→**232**. Docs synced (README,
  AGENTS, CONTRIBUTING, AUDIT_SCOPE, RFP-OUTLINE, ci.yml).
- Full `npm run verify` green (116/116 + 116/116); fresh-clone sim + GitHub
  CI re-run on push.
- Version 0.3.15 → 0.3.16.

## [0.3.15] — 2026-12-20 (mutation battery 15/15 — one false-reason test fixed, three coverage gaps closed)

Test-quality release — **no product-code changes** (every rule file verified byte-identical to 0.3.14 after each probe; `git restore` + `git diff --exit-code` per mutation).

- **New 15-mutation battery** over the rule matrix (window cap, tx cap, fee cap,
  validity lower/upper bounds, withdrawal ban, tx→window invariant, revoke
  shape, agent signature, pause, ADA replacement threshold, pool allowlist,
  cancel-tip bound, quantity match, killable): **15/15 mutations caught** —
  each flips ≥1 test. The generated differential tests flip in lockstep with
  their hand-written twins (mirror↔chain parity has teeth).
- **Fixed `agent_spend_over_tx_cap` — a false-reason test**: it passed
  `simple_datum()` (50 ADA tx cap) against a tx embedding a 5 ADA cap, so the
  refusal came from the datum-mismatch check, NOT the tx-cap rule (disabling
  `tx_caps_ok` did not flip it). It now passes the matching datum, like its
  `over_window_cap` sibling — and flips under mutation.
- **Closed 3 coverage gaps** (mutations that previously flipped NOTHING):
  `agent_spend_window_start_violation` (validity LOWER bound — the TS mirror
  covered it, the chain suite did not),
  `agent_spend_invariant_tx_cap_above_window_denied` (vault-side invariant;
  previously only the generated differential test covered it),
  `placement_trigger_partial_replacement_refused` (ADA replacement THRESHOLD —
  `placement_trigger_not_replaced` has no adapter output, so it could not
  distinguish `>= needed` from `>= 0`).
- Counts: vault 47→**49**, adapter 35→**36**, contracts 108→**111**, grand
  total 223→**226** (TS unchanged at 115). Docs synced (README, AGENTS,
  CONTRIBUTING, AUDIT_SCOPE, RFP-OUTLINE, ci.yml).
- AGENTS.md invariant **#16**: fixture datums passed to `vault_spend` must
  equal the tx-embedded datum — mismatches refuse for the wrong reason.
- Version 0.3.14 → 0.3.15.

## [0.3.14] — 2026-12-20 (TypeScript toolchain unified on 7.1.2 — 0.3.0's claimed adoption made real)

Toolchain-consistency fix found in the production QA pass — no product-code or wire-format changes.

- **Found**: 0.3.0 claimed "TypeScript 5.9.3 → 7.1.2 (full typecheck/build/test
  verification before adoption)", but only the ROOT devDependency was bumped —
  all four workspaces still declared `^5.5.0` and resolved to nested 5.9.3, so
  every build/typecheck actually ran **5.9.3**; TS 7 was never exercised.
  SPEC.md still carried the pre-0.3.0 "deliberately not 7.x" row.
- **Fixed**: root + all workspaces unified on `typescript ^7.1.2` (single
  hoisted compiler; `npm ls typescript` = 7.1.2 deduped everywhere). TS 7 (the
  native compiler) does NOT auto-include `@types/node` — added explicit
  `"types": ["node"]` to `tsconfig.base.json` (symptom: TS2304/TS2591 waves on
  `fetch`/`process`/`URL`/`node:*` globals; the error text prescribes the fix).
- **Verified**: full `npm run verify` green ON 7.1.2 — contracts 108/108,
  TS 115/115 (build + typecheck of src AND tests in all four workspaces),
  both drift guards clean. GitHub CI re-runs the same set on the pushed commit.
- SPEC.md dependency table updated (typescript row now: 7.1.2 unified +
  `types:["node"]` requirement); this entry corrects the 0.3.0 record (history
  left verbatim).
- Dependency freshness re-checked 2026-12-20: aiken 1.1.24, tsx 4.23.16,
  @modelcontextprotocol/sdk 1.32.3, commander 15.1.0, zod 4.6.7, blakejs 1.2.1
  — all npm-latest. @types/node stays on the 22.x line (22.20.8) matching the
  Node 22 runtime (0.3.0 decision; engines >=22).
- **OQ-2 live re-verification on mainnet (2026-12-20)**:
  `scripts/verify-minswap-real-datums.mjs` → `pass: true` — 450/485 real order
  datums decode field-identically, 35 structurally foreign **fail closed**,
  0 unstable re-encodes, 0 unexpected throws (totals moved 486→485 with the
  live UTxO set; the first run hit a transient 15s Koios timeout, the rerun
  passed clean).
- Live smokes: dca-bot example plan (exit 0, no keys/network/funds), CLI
  `build-order` in all three modes (basic / AMM-formula / `--all` — valid CBOR,
  fields hand-checked), `keys generate` (mode 0600), `blueprint-info` (v0.3.14
  script hashes). Fresh clone **from GitHub** at v0.3.14: full verify green on
  TS 7.1.2. GitHub CI green on both the main and tag pushes.
- Version 0.3.13 → 0.3.14.

## [0.3.13] — 2026-12-20 (E31 multi-asset regression coverage)

Test-coverage + docs only — no product-code changes (`minswap_rules.ak` is byte-identical to 0.3.12).

- **E31 multi-asset regressions** (`contracts/lib/minswap_rules.test.ak`): the
  trigger-token-preservation aggregate (`all_trigger_assets_preserved`) was
  only exercised with a SINGLE token. Added two tests over a two-token
  trigger (ADA + tokA + tokB): full preservation accepted (positive
  control) and one-token-leaked-to-a-foreign-address refused (discriminator).
  **Mutation-proven**: replacing the per-asset recursion with a
  first-asset-only check flips exactly
  `placement_trigger_multi_asset_one_leaked_refused` red (108 checks, 1
  error); restoring it returns 108/108 green with a byte-identical file.
  Closes the E31 coverage gap noted in `docs/THREAT_MODEL.md`.
- Counts: adapter 33→**35**, contracts 106→**108**, grand total 221→**223**
  (TS unchanged at 115). Docs synced: README, AGENTS, CONTRIBUTING,
  AUDIT_SCOPE, RFP-OUTLINE, THREAT_MODEL (E31 row), ci.yml step name.
- AGENTS.md: new toolchain gotcha — a stale global `aiken` (observed:
  `~/.aiken/bin` v1.1.19 shadowing the pinned 1.1.24 on PATH) fails
  `aiken check` with a silent exit 1; npm scripts resolve the pinned
  workspace binary, direct invocations must check `aiken --version`.
- Version 0.3.12 → 0.3.13.

## [0.3.12] — 2026-12-20 (local verify == CI; crash-resistance + corruption hardening)

No product-code changes — build/test/docs hardening only.

- **Fixed a real local-vs-CI gap**: `npm run verify` did NOT run the two drift
  guards CI runs, so local verify could pass while CI failed on generated-file
  drift. Added a `drift` script (regenerate + `git diff --exit-code` for wire
  vectors and differential tests) and wired it into `verify` — **local verify
  now runs exactly the CI check set**, so what passes locally passes in CI.
- **CLI crash-resistance fuzz** (`cli/test`): 14 adversarial inputs (no args,
  unknown command, missing options, invalid hex, non-numeric/negative numbers,
  missing files, role path traversal, empty strings) — every one exits in
  {0,1,2} with a clean `error: …` message and **never leaks a stack trace**.
  Verified meaningful: the bad inputs do fail cleanly, not silently succeed.
- **Signer key-file corruption rejection** (`signer/test`): 6 corruption modes
  (truncated JSON, empty file, missing/wrong algorithm, wrong-length vkey,
  non-hex vkey) each reject with a clean Error — never a bogus key — with a
  pristine-file control to rule out false positives.
- **MCP resilience confirmed**: the server survives malformed JSON-RPC (garbage
  lines, unknown method) and still answers a valid initialize, then shuts down
  cleanly.
- Suites: cli 22→23, signer 7→8, TS 113→**115**, grand total **221**. Docs
  synced (README, AUDIT_SCOPE, AGENTS verification model).
- Version 0.3.11 → 0.3.12.

## [0.3.11] — 2026-12-19 (test type-checking + end-to-end flow + cross-component integration)

No product-code changes — test/build/docs hardening only.

- **Test files are now type-checked** (they never were: tsconfig included only
  `src`, and tsx strips types without checking). Added `tsconfig.test.json` to
  all four workspaces; `npm run typecheck` now covers src + test. This
  immediately surfaced **8 latent type errors**, all fixed:
  - `cbor.test.ts`: spurious 2nd arg to `cList([], false)` (TS2554 — `cList`
    takes 1 arg; runtime ignored it, so the test passed while mis-typed).
  - `domain-fuzz.test.ts`: unused `CONFIG` — now **used**: the mutation and
    truncation fuzz run over BOTH datum variants (Allowance + Config), so the
    Config decode branch is fuzzed deliberately instead of by chance.
  - `minswap.test.ts`: unused imports (`cBool`/`cConstr`/`cInt`).
  - `mcp/server.test.ts`: `textOf` parameter over-constrained for the rich
    callTool result union (5× TS2345) — now accepts `unknown` and narrows.
- **End-to-end flow test** (`sdk/test/e2e.test.ts`): the whole owner→agent
  pipeline as one composition — config + allowance datums round-trip through
  CBOR (pin intact), the agent's limit check runs on those exact datums
  (in-range OK / over-cap + paused denied), and the built order datum
  composes with the flow's adapter/vault/pool.
- **Cross-component integration** (`signer/test/key-integration.test.ts`): a
  key generated by the `cav` CLI loads and works in the signer (format +
  key-hash convention pinned) — previously each side was unit-tested but
  never together.
- **Stale-count drift fixed**: README CLI row said 17/17 (actual 22 since
  0.3.8); historical 84/84 clarified as the v4-migration snapshot.
- Suites: sdk 73→76, signer 6→7, TS 109→**113**, grand total **219**.
- Version 0.3.10 → 0.3.11.

## [0.3.10] — 2026-12-19 (builder↔adapter legality proof + fix re-verification)

Closes the last untested loop and re-verifies the previous fix:

- **Builder↔adapter legality differential** (`builder_datum_accepted_by_adapter`,
  in `contracts/lib/differential.test.ak`): the SDK's `buildSwapExactInOrder`
  output is now embedded (as TS-encoded CBOR) into a valid placement scenario
  and asserted ACCEPTED by the adapter's `placement_ok` — proving the builder
  produces legal order datums end-to-end, not just "by construction".
  **Mutation-verified meaningful**: forcing the builder to emit an illegal
  datum (`killable: false`) turns the test red; restoring turns it green.
- **Previous fix re-verified (mutation)**: reverting the 0.3.9 zero-outflow
  mirror fix flips *exactly* `diff_zero_outflow` — the differential test
  guards the fix; restored clean.
- Differential suite: 14 → **15** tests; contracts 105 → **106** (47 vault +
  33 adapter + 7 encoding + 4 wire + 15 differential); grand total **215**.
  Docs synced (README, AUDIT_SCOPE, counts).
- No product-code changes (test infrastructure + docs only).
- Version 0.3.9 → 0.3.10.

## [0.3.9] — 2026-12-19 (differential mirror↔chain testing: the last systematic cross-check)

The TS limit mirror (`sdk/src/limits.ts`) is advisory; the Aiken validator is
the enforcer. Their contract — "every finding maps 1:1 to a validator
rejection, so an offline ok never contradicts an on-chain accept" — was
previously enforced only by inspection. It is now **mechanically checked**:

- **New differential test infrastructure**: `scripts/gen-differential-tests.mts`
  computes the mirror's verdict for a 14-scenario matrix (tx/window caps,
  missing caps, fee, pause, window, invariant, three inclusive boundaries,
  zero/negative outflow) and emits `contracts/lib/differential.test.ak` — a
  self-contained Aiken test per scenario asserting `vault_spend` equals the
  mirror's verdict. Green == mirror and chain agree. CI drift-guards the
  generated file (regenerate + diff, same pattern as wire vectors).
- **Real mirror bug found & fixed by the differential test**: `zero_outflow`
  diverged — the mirror flagged delta==0 as `NONPOSITIVE_OUTFLOW`, but the
  chain EXCLUDES delta==0 from the deltas (no outflow → no cap needed →
  accepts). The mirror violated its own 1:1 contract. Fixed: the mirror now
  flags only delta<0 (value creation → `no_creation` rejects) and treats
  delta==0 as a no-op. The limits test was updated to pin both sides.
  (The chain was right; the advisory mirror was wrong — the safe direction,
  but a real divergence the differential test exists to catch.)
- Generator polish: removed unused Aiken constants (warnings); fixed the
  generated `mk_output` to the proven multi-line `when` form (single-line
  `when` in a record field breaks Aiken's parser).
- Suites: contracts 91→**105** (+14 differential), grand total 200→**214**.
  Docs synced (README, AGENTS repo map + invariant list, AUDIT_SCOPE, RFP,
  CI step name + drift-guard step).
- Version 0.3.8 → 0.3.9.

## [0.3.8] — 2026-12-19 (full-file + full-feature sweep: every file read, every feature exercised)

Exhaustive pass: all 68 tracked files read/reviewed, and a one-shot feature
matrix exercised every user-facing surface end-to-end (**48/48 PASS** — 25 CLI
command/flag/exit-code checks, 9 MCP stdio checks against the built server,
10 SDK export-group checks, script PASS+FAIL paths, dca-bot example).

- **Test-harness bug found & fixed**: the CLI test `run()` helper used
  `execFileSync` + try/catch, which returned `stderr: ""` for SUCCESSFUL runs —
  success-path stderr assertions were vacuous. Switched to `spawnSync` (captures
  both streams on every exit path). Found by the new E4-warning test.
- **New permanent tests** (suites: contracts 88→**91**, CLI 17→**22**, TS total
  104→**109**, grand total **200**):
  - CLI: `--version` matches package.json (pins the single-source fix),
    `--help` lists commands, check-limits validity-window flag wiring,
    encode-datum unknown-type → exit 2, build-order zero-min-receive E4 warning.
  - Aiken: positive 2-of-2 owner-threshold test (the negative-only test could
    hide an always-zero signature count), treasury-donation denial
    (no_forbidden_actions Conway field), grant empty-steps refusal.
- **Stale facts fixed**: encoding.test.ak header said "stdlib v3.0.0" (now
  v4.0.0, conventions re-verified byte-identical); signer/src/index.ts missing
  trailing newline.
- Verified-already-covered (hypotheses checked, not assumed): two-config-refs
  rejection, validity exactly at window bounds (happy path uses
  `[window_start, window_end]`), reference-input cases.
- Version 0.3.7 → 0.3.8.

## [0.3.7] — 2026-12-19 (adversarial rule review: E31 trigger-token escape found & fixed)

Deep adversarial review of the rule set (beyond re-running the suite) found and
fixed a real escape path, plus one mirror divergence and two coverage gaps:

- **E31 — trigger-token escape (contract fix, RED→GREEN→mutation-proven)**:
  `trigger_replaced` bounded only ADA. A token-bearing trigger UTxO (owner
  misconfig / out-of-band send to the adapter address) could route its tokens
  to non-adapter outputs — escaping allowance-cap application entirely (the
  vault accounting only bounds allowance-input outflows). **Fix**: the adapter
  now requires every non-ADA trigger asset to be preserved in adapter-address
  outputs (aggregate ≥ trigger qty); the ADA rule is byte-identical (minimal
  audit diff). Ledger conservation ⇒ only the spender's own inbound tokens
  could leak; trigger-borne tokens cannot. ADA-only triggers (the norm) are
  unaffected. Regressions: `placement_trigger_tokens_must_not_escape` (proven
  RED against the old rule; mutation-disabling the preservation flips exactly
  this test) + `placement_trigger_tokens_preserved_in_cycle_accepted`
  (positive control). Adapter script hash `87a66b0c…` → `85e17e7f…` (vault
  unchanged — fix is adapter-only). Threat register: E31 added.
- **Outflow-key case divergence (SDK fix)**: `outflowsFromJson` kept keys raw,
  so an UPPERCASE asset key produced a false `CAP_MISSING` rejection while the
  lowercase equivalent passed — the mirror diverged from the chain (on-chain
  rules compare case-free bytes). Verified by probe, then fixed: keys normalize
  to canonical lowercase `assetKeyHex` form; case-variant collisions SUM (never
  silently drop a quantity). Two regression tests.
- **Boundary coverage gaps closed**: `agent_spend_fee_exactly_at_max_accepted`
  (pins the inclusive `fee <= max_fee` boundary) and `co_signed_paused_refused`
  (pause blocks the co-signed escalation path too). Reference-input and
  validity-boundary cases were verified already covered (two-config-refs test;
  the happy path uses exactly `[window_start, window_end]`).
- Suites: contracts 84→**88** (45 vault + 32 adapter + 7 encoding + 4 wire),
  TS 102→**104** (sdk 73). Total **192**. Docs synced (THREAT_MODEL E31,
  AUDIT_SCOPE, VERIFIED_API_FACTS hash, AGENTS invariant #15, RFP, README).
- Version 0.3.6 → 0.3.7.

## [0.3.6] — 2026-12-19 (fix-everything sweep: publish guard, actions, YAML fix, two observations closed from source)

- **Root `package.json` now `private: true`** — monorepo-root accidental-publish
  guard (was missing; root was publishable by accident).
- **GitHub Actions bumped to latest majors**: `actions/checkout@v4 → v7`,
  `actions/setup-node@v4 → v7` (registry-checked latest: v7.0.1 / v7.2.0).
- **CI YAML syntax error fixed** (introduced by the 0.3.5 step-name edit — an
  unquoted `": "` inside a step name; the fresh-clone sim runs commands, not the
  YAML, so it didn't catch this). ci.yml now parse-verified with a YAML parser;
  step-name colon hazard noted.
- **Minswap expiry clock RESOLVED FROM SOURCE** (closes the last open OQ-3 item):
  the frozen Minswap V2 code proves POSIX-ms expiry semantics — `utils.ak` caps
  validity windows at `10 * 60 * 1000` (ms), derives the "current time"
  approximation from the validity-range midpoint, and compares order expiry
  against validity-range-derived times in both the execution and cancellation
  paths. Minswap order expiry = POSIX ms = the unit our SDK writes. No preprod
  confirmation needed for units; only E18 liveness remains empirically observable.
- **Conway tx-body observation RESOLVED**: the map-encoded bodies seen via Koios
  `/tx_cbor` are the canonical Conway on-chain encoding (Conway CDDL: integer-keyed
  map + tagged sets — official portal), NOT an indexer artifact and NOT a
  van-Rossem change (van Rossem = intra-era fork, "no new transaction format").
  Milestone notes added: tx tooling must handle map bodies + tagged sets; Dijkstra
  (CIP-167) drops the standalone `valid` bool (3-element form).
- TODO/FIXME sweep: zero in product code (only hit is inside gitignored stdlib
  build artifacts). Stale-count sweep: clean (remaining historical counts are
  correct-as-history CHANGELOG entries). Runtime audit: 0 vulnerabilities.
  git fsck: clean.
- Version 0.3.5 → 0.3.6.

## [0.3.5] — 2026-12-19 (CI-breaking bug caught by fresh-clone simulation — fixed)

- **Bug (would have failed every CI run)**: the first-ever fresh-clone CI simulation
  (clone → `npm install` → exact workflow steps) showed `typecheck` failing with
  2× TS2307 ("Cannot find module 'cardano-agent-vault-sdk'") on a clean checkout:
  tsc resolves workspace imports via the `types` condition → `sdk/dist/index.d.ts`,
  but the workflow ran typecheck BEFORE build. It passed locally only because
  stale `dist/` from earlier manual builds masked it.
- **Fix**: `build` now runs before `typecheck` in `verify`, the CI workflow, and
  the AGENTS.md dev loop. Root `npm run build --workspaces` is topologically
  ordered (sdk builds before cli/mcp — empirically confirmed), so workspace
  resolution works on a clean checkout. `paths`-to-source was evaluated and
  rejected (TS6059 rootDir conflict with `rootDir: "src"`).
- **Proof**: clean-state `npm run verify` (all `dist/` removed) green; full
  fresh-clone simulation re-run against the committed state — every workflow
  step passes.
- Node runtime check: this machine has Node 22.19.0 only (CI's `node-version: 22`
  resolves latest 22.x on the runner — the verified combination); git fsck clean.
- No product-code changes. Version 0.3.4 → 0.3.5.

## [0.3.4] — 2026-12-19 (OQ-3 RESOLVED — validity-range units pinned)

- **OQ-3 resolved from authoritative sources** (no probe needed for the unit
  itself): Plutus V3 scripts see `tx.validity_range` in **POSIX milliseconds** —
  the tx body carries slots (TTL/validity-start, phase-1/consensus) and the ledger
  converts each finite bound to the POSIX time its slot starts at. Sources:
  official developer portal "Validity range normalization" (links cardano-ledger
  Conway `TxInfo.hs` L799–811), portal "Debugging CBOR", IOG "Time handling on
  Cardano part 2". Conway/V3 produces exactly 4 bound shapes; lower inclusive,
  upper exclusive.
- **No logic change needed** — every vault/adapter time comparison is
  unit-agnostic; the subset check and expiry check are correct in ms with the
  ledger's inclusivity semantics. What changed: all parameter docs now state
  POSIX ms explicitly (SDK `expiry`/validity comments, `types.ak` window
  comments, CLI `--expiry`/`--validity-*` descriptions, MCP tool schemas,
  dca-bot fixture).
- **Devnet items downgraded from blocker to confirmation**: empirical ms-conversion
  check (E2E) + Minswap batcher expiry clock (undocumented in the frozen types —
  preprod confirmation; affects cancel-scheduling liveness (E18) only).
- Freshness re-checked this pass: aiken 1.1.24 (= npm = GitHub latest), TS 7.1.2,
  MCP SDK 1.32.3, commander 15.1.0, tsx 4.23.16, blakejs 1.2.1, zod 4.6.7,
  @types/node 22.20.8 (latest 22.x, matches runtime).
- Contract edits are comment-only — script hashes verified unchanged.
- Version 0.3.3 → 0.3.4.

## [0.3.3] — 2026-12-19 (OQ-2 RESOLVED — real-chain datum verification)

The project's mandatory pre-preprod gate — decode REAL Minswap order datums with
the mirror types — is **resolved with live mainnet evidence**:

- **451/486 real mainnet order datums decode field-identically** through the
  frozen-release (`minswap-dex-v2@c3293ad`) mirror, and **every decoded datum
  re-encodes BYTE-IDENTICAL** (0 unstable) — the SDK encoder is canonical against
  real-world bytes. Real-data variant coverage: SwapExactIn 443, SwapMultiRouting 5,
  PartialSwap 1, ZapOut 1, Withdraw 1; cancellers OAMSignature 448 + OAMSpendScript 3;
  expiry Some 2 / None 449; receiver stake credentials (key + script).
- **35 structurally foreign datums** (older Minswap versions / non-order objects
  sharing the order credential — proven structurally: field-count/type mismatches,
  a factory-token object, Koios indefinite-wrapped records) **all fail closed**:
  clean Error, never a silent mis-decode, never a TypeError/RangeError leak.
  The deny-by-default posture (E19) now holds against real anomalous data.
- **Ledger-vs-Aiken serialise question settled**: real Minswap datums use the same
  Aiken compact-constr-tag encoding as the SDK (`d879…`), byte-exact.
- **New facts confirmed on real chain data**: datum hash = blake2b-256(datum CBOR);
  Koios 5120-byte body cap (live-confirmed, matches the provider's chunking);
  `/credential_utxos` accepts hex credentials; `/datum_info` `bytes` = raw datum CBOR
  (with an occasional indefinite-wrapping transport artifact — unwrap before decoding);
  blakejs Uint8Array gotcha documented (AGENTS.md #13/#14).
- **New re-runnable audit tool**: `scripts/verify-minswap-real-datums.mjs` — live
  Koios fetch or `--datums` offline; pass criteria = canonical re-encode + fail-closed
  rejections + ≥1 decode; exit codes 0/1/2. Verified live (PASS) and offline (PASS).
- Docs: VERIFIED_API_FACTS §OQ-2 (full evidence + method), THREAT_MODEL OQ-2 →
  RESOLVED, AUDIT_SCOPE item 1 → done, minswap_types.ak header updated, README
  verified-status row added.
- No contract logic changed (mirror-type comment only; script hashes unchanged).

## [0.3.2] — 2026-12-19 (latest stdlib + measured on-chain budgets + fuzz + packaging proof)

- **Aiken stdlib v3.0.0 → v4.0.0** (latest; requires compiler v1.1.24 = our pin). Only relevant breaking change: multiasset type `Value` → `Assets` (mechanical rename, 4 files); the `script_purpose.compare` ordering fix is unused here. **Proof of wire-identity**: all 84 contract tests green unchanged and the TS↔Aiken wire vectors regenerate byte-identical. Vault script hash UNCHANGED (`0b42d370…`); adapter hash changed (`2b860b9e…` → `87a66b0c…`, stdlib function compilation). Minswap upstream re-verified still frozen at `c3293ad` (v2.0.0) — mirror current. Full facts: docs/VERIFIED_API_FACTS.md §stdlib v4 migration.
- **On-chain budgets measured** (first pre-audit numbers): current mainnet Conway limits 16.5M mem / 10B cpu / 16,384 B per tx. Rule-function worst cases: adapter 32.2% mem / 15.9% cpu, vault 29.3% / 14.5% — inside the ≤60% audit target. Script sizes: adapter 5,946 B, vault 5,432 B; a placement tx carries BOTH witnesses = 69.4% of the tx-size limit → fits with ~5 KB headroom (projected ~79%); devnet E2E must measure the exact size; reference-input mitigation documented. Over-budget batches fail inclusion (fail closed). VERIFIED_API_FACTS §Execution budget + AUDIT_SCOPE Budgets item updated.
- **Domain fuzz suite (4 tests, SDK 67→71)**: 2,000 random byte strings + 2,000 byte-flip mutations of a valid datum + full truncation sweep + 1,000 order-datum mutations. Property: every input is either rejected with a CLEAN Error (no TypeError/RangeError leak — the unguarded-access bug class) or re-encode-stable. The money decoders hold.
- **Packaging proven end-to-end**: `npm pack` all four packages (dist-only, zero src/test leakage), clean-room install of the tarballs, then exercised the INSTALLED artifacts: `cav` bin (version + blueprint-info), SDK import + datum round-trip, signer keygen, MCP server stdio handshake — all from node_modules. Per-package READMEs added (publish completeness).
- Suites now **186 total** (84 contracts + 102 TS: sdk 71 · cli 17 · mcp 8 · signer 6).

## [0.3.1] — 2026-12-19 (QA pass: coverage closure + stale-fact corrections)

No behavior changes — verification, coverage, and documentation accuracy only.

- **Koios provider now tested** (mocked fetch — the last module without tests): endpoint URLs, timeout-signal wiring on every request, 429 backoff-then-success, non-429 error surfacing without retry, chunked POSTs under the body cap. SDK 62→67; suites total 182.
- **Stale script-hash facts corrected**: the E30 fix changed BOTH validator script hashes (vault `7199f806…`→`0b42d370…`, adapter `549695ae…`→`2b860b9e…`); docs were still quoting pre-E30 values. VERIFIED_API_FACTS updated + guidance added (never pin hashes in tests — assert identity + shape).
- CI step name corrected (83→84 tests); CI YAML parse-verified; blueprint structure verified (Plutus V3, Aiken v1.1.24, 4 handler entries, 56-hex hashes, datum/redeemer schemas present).
- **Re-verification on the committed state** (this pass): E30 mutation replay (pin disabled → exactly the 3 pin tests flip, exact prediction match, restored clean); empirical probes for both 0.3.0 codec fixes (≥2^64 throws, 31-byte bytestring round-trips, −2^64 boundary, strict fromHex), role sanitization (CLI+signer), CLI fee defaults; no deprecated MCP `Server` imports remain; registry freshness re-checked (aiken 1.1.24 = npm latest = GitHub latest; TS 7.1.2, MCP SDK 1.32.3, commander 15.1.0, tsx, blakejs, zod 4.6.7 all latest); runtime dependency audit still 0 vulnerabilities.
- Validator-shell direct-call testing investigated and deliberately skipped: Aiken validators are not importable in unit tests; the shells are 5-line pure delegations (compiler-enforced signatures, literal `else → False`), and the generated deserializer path is already proven by the wire vectors.

## [0.3.0] — 2026-12-19 (latest toolchain/APIs + two codec bugs caught by fuzzing)

### Bug fixes (found by the new fuzz/boundary tests — verified, not assumed)
- **CBOR encoder: integers ≥ 2^64 silently truncated.** `writeHead` wrote the 8-byte form and dropped high bits — `cInt(2^64)` encoded as `0` (verified: `1b0000000000000000`). The Plutus-Data CBOR subset has no bignum form; out-of-range values now **throw** instead of corrupting caps/amounts.
- **CBOR decoder: `ai=24,value=31` conflated with the `ai=31` indefinite marker.** `parseHead` collapsed both to `arg=31n`, so EVERY 31-byte bytestring (`58 1f …`) was rejected as "indefinite-length bytes", and a definite 31-item array could misparse as indefinite. `parseHead` now passes `ai` through explicitly; truncated headers get clean errors. Found by the deterministic 500-tree fuzz — no existing fixture happened to be exactly 31 bytes.
- **Key-file role sanitization** (CLI `keys generate --role`, signer `saveKeyPair`): role becomes part of a filename — now validated `[A-Za-z0-9_-]{1,64}` (path-escape hygiene).

### Latest toolchain & APIs (all version-checked against the registry, 2026-12-19)
- **TypeScript 5.9.3 → 7.1.2** (current `latest` dist-tag; full typecheck/build/test verification before adoption).
- **MCP server migrated off the deprecated `Server` class** (marked `@deprecated` in SDK ≥1.32) **to the current `McpServer` + `registerTool` high-level API**, with zod 4 input schemas as a first validation layer (jsonio remains the enforcement layer). Tool names and JSON response contracts unchanged — all 8 MCP tests + stdio smoke re-verified.
- **engines `>=20.8.0` → `>=22.0.0`** — Node 20 reached EOL (April 2026); CI already runs Node 22. `@types/node` stays at latest 22.x (matches the runtime).
- **Dependency audit: runtime tree = 0 vulnerabilities** (`npm audit --omit=dev`, re-verified after every change). Dev tree carries 8 advisories, ALL under `@aiken-lang/aiken@1.1.24` (the current release): binary-download (axios) and in-repo file-op (glob/tar/cross-spawn/brace-expansion/minimatch) paths with no untrusted-input surface, never shipped. npm `overrides` were tested and proven ineffective for nested placements under npm 11.6.2 (lockfile ground truth, isolated repros) — deliberately NOT shipped as dead config; revisit when aiken ships updated deps or npm fixes nested-override resolution.
- **Koios API v1 verified current** (OpenAPI spec v1.4.2; the official Cardano developer portal documents `/api/v1` for all three networks; live preprod `tip()` exercised through the provider).
- Confirmed current: aiken 1.1.24 (npm latest), tsx 4.23.16, blakejs 1.2.1, commander 15.1.0, @modelcontextprotocol/sdk 1.32.3.

### Test coverage expansion (161 → 177 total)
- **SDK 50 → 62**: new jsonio suite (JSON↔domain identity round-trips, strict-rejection matrix, E30 pin validation), CBOR range/boundary/truncation/fuzz tests, **all-11-OrderStep-variant** encode→decode round-trips + discriminant-tag pins (OQ-2 readiness).
- **Contracts 83 → 84**: all-11-OrderStep-variant `serialise → deserialise → typed expect` round-trip (mirror fidelity for every Minswap shape, both amount-option sub-variants).
- **CLI 15 → 17**: role-traversal rejection, redeemer encoding. **Signer 5 → 6**: role validation.

## [0.2.0] — 2026-12-19 (production-standard review: E30 security fix + hardening)

### Security — E30 fixed (found during the production-standard review)
- **Vulnerability**: outputs at a script address are free to create, so an attacker could plant a look-alike `Config` datum and reference it instead of the real one. Pre-fix this granted forged owner authority (`OwnerManage{Sweep}` over a victim allowance input = theft — owner_path had no accounting) and allowed pause bypass (reference an unpaused copy).
- **Fix**: `AllowanceDatum.config_ref = (tx_id, output_index)` pins the legit Config UTxO. `config_pinned_ok` authenticates the tx's single reference input against the pin on EVERY path that reads config (agent, co-signed, owner, adapter). Owner actions are now anchored to exactly one allowance INPUT; treasury inputs ride along in the same tx; treasury-only owner txs fail closed until the Slice-3 beacon/token design.
- **Regressions (5 new tests)**: `attack_planted_config_owner_sweep`, `attack_planted_config_pause_bypass`, `placement_pinned_config_required`, `owner_sweep_treasury_only_denied`, `owner_sweep_two_anchors_denied`. Contracts now **83/83** (43 vault + 29 adapter + 7 encoding + 4 wire vectors).
- **Mutation-verified (audit-trail honesty note)**: `attack_planted_config_pause_bypass` was proven RED against the pre-fix code at discovery time. `attack_planted_config_owner_sweep` initially had a flawed signatory (signed with the agent key, so the signature check — not the pin — rejected it); found during post-commit mutation verification, fixed to sign with the evil config's owner key (what a real attacker does), and the theft was then proven by mutation replay: restoring the pre-fix `owner_path` turns it RED. Both mutations flip EXACTLY the predicted test sets: pin-disabled → {owner_sweep attack, pause bypass, adapter pin}; pre-fix owner_path → {owner_sweep attack, treasury-only denied, two-anchors denied}.
- **Wire-format change**: `config_ref` appended to `AllowanceDatum` (field order = wire format). Wire vectors regenerated; SDK `types.ts`/`jsonio.ts` updated in lockstep (strict JSON parsing: 32-byte tx id required).
- Docs: THREAT_MODEL E30 + E23 cross-note, SPEC §18.1/§18.2 synced to the implemented schema, AUDIT_SCOPE + VERIFIED_API_FACTS + AGENTS invariants updated.

### Hardening & quality
- **Strict `fromHex`** — invalid hex characters now throw instead of silently zero-filling (input-boundary corruption class); tested.
- **`direction` validated** in CLI (`--direction`) and MCP (`cav_build_order`) — previously any invalid value silently became `b2a`.
- **Koios provider**: request timeout (15s) on every call + 429 backoff on all endpoints (was POST-only, no timeout).
- **DRY**: shared wire primitives extracted to `sdk/src/constr.ts` (was duplicated in types.ts/minswap.ts); duplicate decode paths collapsed; `limits.ts` uses the SDK codec.
- **tsconfig**: `noUnusedLocals` + `noUnusedParameters` enabled (caught 2 dead imports immediately).
- **Version single-sourced**: `cav --version` and the MCP serverInfo now read package.json (no drift).
- **Build verified**: `tsc` build added to `verify` + CI (dist artifacts smoke-tested: CLI + MCP handshake run from dist).
- CLI: merged duplicate SDK import block; `minimum_receive = 0` now prints an explicit E4 warning; fixed option-description typo.
- **CLI bug found by manual verification**: `build-order --reserves-in/--reserves-out` without explicit `--fee-num/--fee-den` crashed with `Cannot convert undefined to a BigInt` — the option descriptions promised defaults (30/10000) that were never set. Real commander defaults added + regression test (CLI 14→15).
- New regression tests: CLI 12→15 (invalid direction, invalid hex, fee-defaults), MCP 6→8 (invalid direction, missing `configRef`). Suites now 161 total (83 contracts + 78 TS).
- **Verification battery (post-commit)**: mutation-tested the E30 suite (pin-disabled and pre-fix-owner_path replays flip exactly the predicted test sets); full manual CLI/MCP/signer passes against built dist artifacts; live Koios preprod `tip()` check; ad-hoc non-fixture allowance proven decodable through Aiken's on-chain deserializer (JSON→SDK→CBOR→Aiken, field-identical).
- Package metadata completed for `mcp` + `signer` (repository/files/main/exports/keywords).
- `.gitattributes` (LF enforcement); CHANGELOG trailing newline.

## [0.1.0] — 2026-12-19 (Slice-1: built & offline-verified)

### Contracts (Aiken 1.1.24 · Plutus V3 · Conway) — 78/78 tests
- **Vault core** (`contracts/lib/types.ak`, `vault_logic.ak`, `validators/vault.ak`): ConfigDatum/AllowanceDatum schema; AgentSpend / CoSignedSpend / OwnerManage{Sweep, UpdateConfig, SetPaused, Revoke} paths; deny-by-default datum guards (constr index + field count); window enforcement via tx-validity subset; exact per-asset accounting (spent = input − continuation); tx/window caps with required ADA entry; fee cap; turnover-budget semantics (single fixed window — boundary-burst class eliminated by design); order outputs ⟺ adapter trigger spent; co-signed path refuses order destinations (Slice-1).
- **Minswap V2 adapter** (`minswap_types.ak`, `minswap_rules.ak`, `validators/minswap_adapter.ak`): full 11-variant OrderStep mirror of `minswap-dex-v2@c3293ad`; place-only SwapExactIn{killable} validation (8-rule set: canceller=OAMWithdrawScript(adapter), receivers=vault, step/pool/fee/expiry bounds, no ref scripts, single-asset value shape, ≥1 order, ADA≥fee); self-sustaining trigger cycle (replacement ≥ spent); malformed-datum crash = rejection.
- **Encoding conventions pinned** (`encoding.test.ak`, 7 tests): compact constr tags; Aiken Option inversion (Some=Constr 0); **Bool = Constr(1/0,[]) — never f4/f5**; tuples-as-lists; serialise_data chain.
- **TS↔Aiken wire vectors** (`wire_vectors.test.ak`, generated, 4 tests): TS-encoded allowance/config/full-order-datum/redeemer decode through Aiken's generated typed deserializer to field-identical values.

### SDK (`sdk/`) — 50/50 tests
- Hand-rolled Plutus-Data CBOR codec (zero runtime deps), golden-pinned against Aiken vectors + CSL cross-checks; strict decoder (rejects major type 7).
- Domain types mirroring the Aiken schema (encode + decode, shape-validated).
- Minswap mirror: order builder (rule-legal by construction), AMM formula (`swapExactInDelta`), Address/Credential/OAM/OrderStep codecs.
- Offline limit mirror (`checkAgentSpend`) — every finding code maps 1:1 to a validator rejection.
- JSON I/O converters (hex bytes / decimal strings), read-only Koios provider (keyless, chunked, backoff).

### CLI `cav` (`cli/`) — 12/12 tests
- Offline-first commands: `blueprint-info`, `keys generate` (ed25519, 0600), `check-limits`, `build-order`, `encode-datum`; `--json` everywhere; exit codes 0/1/2.

### MCP server (`mcp/`) — 6/6 tests
- 4 tools (`cav_blueprint_info`, `cav_check_limits`, `cav_build_order`, `cav_encode_datum`) over stdio; real-client handshake tests; verdicts never surface as tool crashes; malformed input → structured error.

### Signer primitives (`signer/`) — 5/5 tests
- ed25519 generate/save(0600)/load(integrity-checked)/sign/verify; BLAKE2b-224 key hashing. Agent keys only — no owner-key paths exist.

### Examples & docs
- `examples/dca-bot/`: offline strategy planner (limits → formula → order datum) + MCP wiring recipe.
- `docs/VERIFIED_API_FACTS.md` (toolchain ground truth), `docs/THREAT_MODEL.md` (E1–E29 + OQ gates), `docs/AUDIT_SCOPE.md` (Slice-1 scope), `docs/RFP-OUTLINE.md` (PRIME submission outline).
- README / AGENTS / CONTRIBUTING / SECURITY / CI (offline suites + wire-vector drift guard).

### Not yet (explicitly)
- On-chain tx build/sign/submit wiring; devnet E2E; preprod attack replays & budget measurements; OQ-2 real-datum verification; OQ-3 validity-unit probe; cancellation (Slice-2); LP/claims (Slice-3); allowance-token authentication; beacon/token-anchored treasury owner flows (E30 follow-up); audit; any mainnet deployment.
