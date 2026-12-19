# VERIFIED API FACTS — Aiken 1.1.24 / stdlib v4.0.0

All facts below were verified empirically on 2026-12-19 by compiling and running probes/tests in this repo (`contracts/`), or read from the pinned stdlib source (aiken-lang/stdlib @ v4.0.0; migrated from v3.0.0 same day — see §stdlib v4 migration). Nothing here is assumed. Toolchain: npm `@aiken-lang/aiken@1.1.24`, Node v22.19.0, macOS arm64.

## Validator syntax (Aiken 1.1.24)

- Named handlers: `spend`, `mint`, `withdraw`, `publish`, `vote`, `propose`, plus `else (ctx: ScriptContext)` for everything else.
- Handler signatures (verified by compilation):
  - `spend(datum: Option<T>, redeemer: R, input: OutputReference, self: Transaction)` — 4 args.
  - `withdraw(redeemer: R, credential: Credential, self: Transaction)` — 3 args (credential = the withdrawing stake credential; for a script adapter this IS the adapter's own hash — no self-reference problem).
  - `publish(redeemer: R, certificate: Certificate, self: Transaction)` — 3 args.
  - `mint(rdmr: R, policy_id: PolicyId, transaction: Transaction)` — 3 args (per aiken-lang official example).
- Typed datum/redeemer parameters are auto-deserialized from ledger `Data`; pattern matching on the typed enum works.
- "Validators require at least 2 and at most 3 arguments" applies per handler; `spend` takes 4 (datum, redeemer, input-ref, self).

## Data & decoding

- Typed expects from `Data` work: `expect n: Int = d`, `expect bs: ByteArray = d`, `expect o: MyType = d` (custom types use the generated deserializer). A shape mismatch CRASHES — in a validator that is a rejection (deny-by-default behavior confirmed).
- `unconstr_index(d: Data): Int` and `unconstr_fields(d: Data): List<Data>` builtins work on round-tripped datums. Constr indices pinned by test: `VaultDatum.Config = 0`, `VaultDatum.Allowance = 1` (declaration order).
- Shape guards (constr index + field count) successfully skip foreign datums without crashing — the mechanism that lets order datums ride along in the same tx.
- `transaction.find_input(inputs, ref)`, `transaction.placeholder` (empty Transaction for tests), record-update syntax `Transaction { ..placeholder, field: v }` all work.

## CBOR encoding — GROUND TRUTH (CSL-verified 2026-12-19)

Cross-checked Aiken's serializer against **CSL** (the ledger reference library, `@meshsdk/core-cst` `parseDatumCbor`) — this section is empirically settled, not assumed.

### Compact constr tags (CSL-verified)

Alternative 0–6 → CBOR tags **121–127**; alternative ≥7 → tag **1280+(alt−7)**. The tag itself carries the alternative — there is no separate alt element in the array. CSL `parseDatumCbor` results:

| Bytes | CSL reading |
|---|---|
| `d8799f182aff` | Constr(**0**, [42]) — this is Aiken's `serialise(Some(42))` |
| `d87a80` | Constr(**1**, []) — this is Aiken's `serialise(None)` |
| `d87980` / `d8799fff` | Constr(0, []) — ledger-standard None |
| `d87a9f182aff` | Constr(1, [42]) — ledger-standard Some(42) |
| `182a` | int 42 |
| `9f0102ff` | indefinite array [1,2] — **tuples serialize as lists** (the Gendo stuck-funds lesson, pinned) |

### ⚠ The Option inversion (critical)

**Aiken's Option convention is `Some = Constr(0, [x])`, `None = Constr(1, [])` — the REVERSE of the Haskell/Plutus-Tx ledger standard (`None = Constr(0)`, `Some = Constr(1)`).** Verified by four typed-expect probes (`contracts/lib/encoding.test.ak` history + CSL cross-checks):

- Aiken-format bytes decode correctly through the typed deserializer (the on-chain path) ✅
- Ledger-standard Option bytes (`d87980`, `d87a9f182aff`) are **rejected** by Aiken's typed deserializer ❌

Consequences (all load-bearing):
1. **The TS SDK encoder must emit Aiken-convention bytes** for any datum/redeemer containing an `Option`. (Slice-1 vault datums contain NO Options — only Minswap's `expiry_setting_opt` does, and that field is only ever decoded from Minswap-built datums.)
2. **Minswap V2 is written in Aiken** → their order datums follow Aiken conventions → our mirror types decode them consistently. OQ-2 narrows to *structural* verification (field order/nesting) against real datums — still a mandatory preprod gate.
3. **Aiken test fixtures are trustworthy**: `serialise → deserialise → typed expect` round-trips are exactly the format the validator accepts (f3/f4-style probes pass).
4. User-defined enums (VaultDatum, OrderStep, OAM…) use declaration order in BOTH worlds (Config=0, Allowance=1 pinned by gate tests) — the inversion is Option-specific.

### ⚠ Bool is Constr-encoded — NOT f4/f5 (critical, found 2026-12-19)

Plutus Data **never uses CBOR simple values** for Bool. Verified three ways (Aiken `serialise` probes, Aiken `deserialise` rejection, CSL `parseDatumCbor`):

| Value | Bytes | Meaning |
|---|---|---|
| `True` | `d87a80` | Constr(1, []) |
| `False` | `d87980` | Constr(0, []) |
| `f5` / `f4` | — | **rejected** by Aiken's `cbor.deserialise` (major type 7 unsupported) — never emit these |

Consequences (all implemented + tested):
1. The TS encoder (`sdk/src/cbor.ts` `cBool`) emits Constr forms; the decoder throws on major type 7.
2. Aiken's `cbor.deserialise` (test helper) cannot read `f4`/`f5` — any hex vector containing them returns `None` (this silently broke three wire vectors until fixed).
3. Bool ambiguity is resolved at the domain layer only (`boolOf` where the schema says Bool) — `Constr(0/1,[])` is also the Option None/Some shape elsewhere; context decides.

### TS↔Aiken wire compatibility — PROVEN offline (wire_vectors.test.ak)

Generated by `sdk/scripts/gen-vectors.mts` (drift-guarded): TS-encoded fixtures for AllowanceDatum, ConfigDatum, a full MOrderDatum (bools, Address, OAM, OrderStep, Option<(Int,Int)>, ExtraOrderDatum), and an OwnerManage/UpdateConfig redeemer are fed to Aiken's `deserialise` + the **generated typed deserializer (the on-chain decode path)** and asserted field-identical to Aiken-side fixtures. **4/4 green.** Remaining OQ-2 scope: structural check against REAL Minswap mainnet/preprod datums (field order/nesting from live txs) before preprod use.

### Chain composition

- `serialise_data(d: Data): ByteArray` composes with `deserialise(bytes): Option<Data>`; typed expects (`expect x: T = d`) work for Int, ByteArray, Bool, custom types, and crash on shape mismatch (= validator rejection — deny-by-default confirmed).
- Golden vectors pinned by `encoding.test.ak`: int/None/Some/tuple/round-trip/serialise_data-chain/unconstr-index.

## Types & stdlib (v4.0.0)

- `Lovelace = Int`; `PolicyId = Hash<Blake2b_224, Script>`; `AssetName = ByteArray`; hashes behave as ByteArray (comparisons with `#"..."` literals compile).
- **ADA in the multiasset type is the entry `(ada_policy_id, ada_asset_name)` = `("", "")`** — always use the stdlib constants, never hand-typed empties. (v4 renamed the type `Value` → `Assets`; the empty-unit convention and all function signatures are unchanged — re-verified by the full suite + wire vectors.)
- Multiasset API verified (v4 `Assets`, formerly `Value`): `from_lovelace`, `from_asset`, `add` (signed), `merge`, `negate`, `flatten → List<(PolicyId, AssetName, Int)>`, `quantity_of`, `lovelace_of`, `is_zero`, `zero`, `without_lovelace`.
- `Credential = VerificationKey(VerificationKeyHash) | Script(ScriptHash)`; `PaymentCredential = Credential`; `Address { payment_credential, stake_credential: Option<StakeCredential> }`; `from_script(h)`, `from_verification_key(vk)`.
- `Transaction` fields (on-chain view): inputs/reference_inputs are `Input { output_reference, output }` — **inputs carry resolved outputs (inline datums visible)**; outputs: `Output { address, value, datum: Datum, reference_script }`; `Datum = NoDatum | DatumHash | InlineDatum(Data)`; also fee, mint, certificates, withdrawals (`Pairs<Credential, Lovelace>`), validity_range, extra_signatories, redeemers, datums, id, votes, proposal_procedures, current_treasury_amount, treasury_donation.
- **`extra_signatories` IS the signatory list** — `list.has(tx.extra_signatories, key_hash)` is the signature-check pattern (confirmed against 4+ independent real-world Aiken contracts: aiken-lang hello_world, CF developer-portal oracle, eUTxO-Fundamentals, orbistry/bullet).
- `ValidityRange = Interval` with `IntervalBound { bound_type: NegativeInfinity | Finite(Int) | PositiveInfinity, is_inclusive }` — **units RESOLVED (OQ-3, 2026-12-19): Plutus V3 scripts see POSIX milliseconds**; see §OQ-3 below. Vault logic is unit-agnostic (datum stores the same unit the SDK writes).
- `Pairs`/`Pair` are PRELUDE (no import); `Pairs` pattern-matches as a list (`[]`, `[x, ..rest]`).
- **Prelude shadowing trap (v3 era):** the prelude had its own `Value` type — ALWAYS import `cardano/assets` names explicitly. In v4 the multiasset type is `Assets`, which sidesteps the collision (the rename "leaves room for the new builtin `Value`" per the stdlib changelog) — but the explicit-import discipline still applies.
- `list.*` verified: `has, filter, find_map, head, length, any, map, foldr`. `and { a, b }` block and `?` operator exist in stdlib usage.

## Language gotchas (Aiken 1.1.24)

- **No generics in fn signatures** — `fn f<A>(...)` is a parse error. Use concrete types.
- **`<>` is NOT ByteArray concatenation** (parses as comparison). Use structured records (e.g. `AssetKey { policy_id, asset_name }`) instead of concatenated units.
- List construction with spread `[x, ..xs]` works; leading-spread `[..xs, x]` unverified — avoid.
- Data-type constructors must be imported explicitly (`Finite`, `Script`, `OAMWithdrawScript`, `PlaceOrder`, …) — even when the type is imported.
- Local project modules import by BASE NAME (`use types.{...}`, `use vault_logic.{...}`) — not by path.
- Multi-statement `when` branches need `{ }`; single-expression branches don't.
- Single-variant enum `when` must NOT have a `_` clause (redundant-pattern error); linter suggests `let Ctor = value` for exhaustive single-variant matching.
- Type ascription `(None : Option<Data>)` is a parse error; use `let x: Option<Data> = None`.
- ByteArray literals must be valid even-length base16 (`#"pp"` fails; `#"0a11c3"` ok).
- Qualified module paths in TYPE position (`cardano/assets.Value`) are parse errors; import the name.
- Tests: `test name() { <Bool expr> }`; `test name() fail { <body> }` expects a crash; files `*.test.ak`; `aiken check` compiles + runs tests.

## Build facts

- `aiken build` → `plutus.json` (CIP-57 blueprint) listing both validators:
  - `vault.vault.spend` / `vault.vault.else` — script hash prefix `0b42d370…`
  - `minswap_adapter.minswap_adapter.spend` / `.else` — script hash prefix `85e17e7f…`
  (the E31 trigger-token fix changed the adapter hash `87a66b0c…` → `85e17e7f…`;
  the vault hash is unchanged — the fix is adapter-only. Hashes are as-of 0.3.7
  and change with ANY contract/dependency edit; full hashes in the generated blueprint, which is
  gitignored — CI rebuilds. Do not pin these in tests; assert validator
  identity + hash shape instead, as cli/test does.)
- **Blueprint `hash` field, verified against aiken source (pallas `ComputeHash`)**:
  28 bytes (56 hex chars), computed as `blake2b-224(plutus_version_tag || compiledCode_bytes)`
  where the tag is the Plutus version number as one byte (v3 → `0x03`). This is the
  script-hash credential used in script addresses — NOT the 32-byte blake2b-256.
  Source: `pallas-traverse hashes.rs` (`ComputeHash<28> for PlutusScript` →
  `Hasher::<224>::hash_tagged(&self.0, VERSION)`), confirmed empirically on this
  project's v3 blueprint. Implication: off-chain address derivation from a
  blueprint hash needs no extra hashing step — the field is already the
  address credential.
- Test status at the v4 migration (historical; current counts live in README/AUDIT_SCOPE): **84/84 green** (43 vault + 30 adapter + 7 encoding + 4 wire vectors), `aiken check` 0 errors, 0 warnings.
- **Koios API v1 is current** (checked 2026-12-19): OpenAPI spec v1.4.2; the official Cardano developer portal documents `*/api/v1` base URLs for mainnet/preprod/preview; live preprod `tip()` exercised through `sdk/src/providers/koios.ts`.

## Execution budget & script size (measured 2026-12-19, pre-audit)

Limits: current mainnet Conway protocol parameters (Cardanoscan, protocol 11, Nov 2026):
**max 16,500,000 mem units/tx · 10,000,000,000 CPU steps/tx · 16,384-byte tx size**.
(No separate datum-size limit in the Conway era — datums count against tx size.)

Worst-case rule-function execution units (from `aiken check` per-test measurements,
stdlib v4): adapter 32.2% mem / 15.9% cpu (`placement_two_valid_orders`); vault
29.3% mem / 14.5% cpu. Both inside the ≤60%-of-tx-limit audit target — but these
measure the pure rule functions; the full validator entry (datum/redeemer
deserialization, witness overhead) adds on top. **Devnet/preprod measurement of
the real validator entry is still required (AUDIT_SCOPE Budgets item).**

Script sizes (compiledCode bytes): adapter **5,946 B** (36.3% of tx limit), vault
**5,432 B** (33.2%). A placement tx spends allowance + trigger in ONE tx → both
scripts in the witness set: **11,378 B = 69.4% of the 16,384 B limit**, leaving
~5.0 KB for body + inline datums + fees (projected total ~79% — fits, headroom is
modest). Two consequences, both tracked:
1. **Devnet E2E must measure exact placement-tx size** (first item of the on-chain
   milestone); order count scales cost linearly (tx size bounds N ≈ ≤50 orders;
   an over-budget batch simply fails inclusion — fail closed, not a vulnerability).
2. **Mitigation if tight: reference inputs** — store each script once at a dedicated
   UTxO and reference by hash; witnesses then shrink from ~11.4 KB to ~112 B total.
   Standard Plutus-V3 pattern; the on-chain milestone decides inline-vs-reference
   with measured numbers.

## OQ-3 VALIDITY-RANGE UNITS (resolved 2026-12-19, authoritative sources)

- **Tx body** (TTL field 3 / validity-start field 8) = **slots** — phase-1/consensus domain.
- **`tx.validity_range` as seen by Plutus V3 scripts** = **POSIX time in milliseconds**.
  The ledger converts each finite slot bound to the POSIX time at which that slot
  starts before phase 2. Sources: official developer portal "Validity range
  normalization" (links cardano-ledger Conway `eras/conway/impl/src/Cardano/Ledger/Conway/TxInfo.hs`
  L799–811); portal "Debugging CBOR" ("the interval information is then converted
  to a POSIX time range and passed to the scripts"); IOG "Time handling on Cardano
  part 2" ("expressed in real time (POSIXTime), rather than slots").
- **Conway/Plutus-V3 shapes** (the only four the ledger produces): both bounds →
  `[finite lower (incl), finite upper (excl))`; lower only → `[finite lower (incl), +∞)`;
  upper only → `(−∞, finite upper (excl))`; neither → `(−∞, +∞)`.
- **Implications for this project**: allowance windows and order expiries must be
  written in POSIX ms (SDK/CLI/MCP parameters now say so explicitly); the vault's
  subset check (`tx_lower ≥ window_start && tx_upper ≤ window_end`) is correct in
  ms with lower-incl/upper-excl semantics; the adapter's expiry check compares
  order expiry (ms) against the tx upper bound (ms) + slack — internally consistent.
  No logic change was needed (all comparisons are unit-agnostic).
- **Minswap's expiry clock — RESOLVED FROM SOURCE (2026-12-19)**: the frozen
  Minswap V2 code proves POSIX-ms semantics independently of our OQ-3 finding —
  `lib/amm_dex_v2/utils.ak` caps the validity window at `10 * 60 * 1000` (a
  10-minute bound expressed in **milliseconds**), derives `current_time_approximation`
  as the validity-range midpoint, and compares order `expired_time` against that
  midpoint (execution path, `pool_validator.ak`) and the validity start
  (cancellation path, `order_validator.ak` → `must_get_finite_start_validity`).
  So Minswap order expiry = POSIX ms — the same unit our SDK writes. No preprod
  confirmation needed for units; only E18 cancel-scheduling liveness remains
  empirically observable (optional preprod item).
- **Remaining devnet item** (downgraded from blocker to confirmation): empirical
  ms-conversion check during E2E (belt-and-suspenders; units are now triple-
  sourced: official portal + cardano-ledger + Minswap source).

## OQ-2 REAL-DATUM VERIFICATION (mainnet, 2026-12-19) — GATE RESOLVED

Re-runnable evidence: `node --import tsx scripts/verify-minswap-real-datums.mjs`
(live Koios fetch or `--datums <file>` offline; exit 0 = pass). Method: Koios
`/credential_utxos` (payment credentials in hex — no bech32 needed) on the
official Minswap V2 order-script hash → `/datum_info` `bytes` (raw CBOR) →
decode with the frozen-release mirror → re-encode and compare.

- **451 of 486 real mainnet order datums decode field-identically** through the
  `minswap-dex-v2@c3293ad` mirror, and **every one re-encodes BYTE-IDENTICAL**
  (0 unstable) — the SDK encoder is canonical against real-world bytes.
- Real-data variant coverage: SwapExactIn 443, SwapMultiRouting 5, PartialSwap 1,
  ZapOut 1, Withdraw 1 · cancellers OAMSignature 448 + OAMSpendScript 3 ·
  expiry Some 2 / None 449 · receiver stake credentials (key + script) present.
- **35 datums are structurally FOREIGN** (not the frozen V2 OrderDatum schema —
  proven structurally: 6-field vs 9-field datums, 3-field vs 4-field SwapExactIn,
  uint where policy bytes belong, 1-field addresses, a factory-token ("MSF")
  object, Koios indefinite-wrapped records). They are older-version/non-order
  artifacts sharing the order credential. **All 35 fail closed** — clean Error,
  never a silent mis-decode, never a TypeError/RangeError leak. The deny-by-default
  posture holds against real anomalous data (E19's promise, now empirically shown).
- **Datum-hash formula confirmed on real chain data**: `datum_hash = blake2b-256(datum CBOR)`
  (32 bytes; original on-chain bytes verified == Koios `bytes`, hash matches).
- **Aiken Constr-tag conventions confirmed on real chain**: real Minswap datums
  use the same compact-constr-tag encoding as our SDK (`d879…` Constr(0)), NOT
  ledger-standard alternative-element encoding. The ledger-vs-Aiken serialise
  question OQ-2 existed to settle: **settled — Aiken conventions, byte-exact**.
- blakejs gotcha (cost one false alarm): `blake.blake2b(...)` returns a Uint8Array —
  use the SDK `toHex()`, NEVER `.toString("hex")` (Uint8Array ignores the arg and
  prints comma-separated decimals).
- Koios operational facts (all exercised live): `/tx_cbor` (raw tx CBOR, keyless),
  `/datum_info` (`bytes` = raw datum CBOR; may wrap SOME records in an
  indefinite-length bytestring — a transport artifact, never valid Plutus Data —
  unwrap before decoding), `/credential_utxos` (hex payment credentials),
  **5120-byte request-body cap confirmed live** (datum_info needs ≤60 hashes/call;
  matches the chunking in `sdk/src/providers/koios.ts`).
- Observation RESOLVED (2026-12-19): the MAP-encoded Conway bodies seen via
  `/tx_cbor` (`{0: inputs(tagged set), 1: outputs, 2: fee, 3: ttl}`, root
  `[body, wits, valid-bool, aux]`) are the **canonical Conway on-chain encoding**
  — the Conway CDDL on the official developer portal defines `transaction_body`
  as an integer-keyed map with tagged sets. It is NOT an indexer artifact and NOT
  a van-Rossem change (van Rossem, 2026-07-18, epoch 644, protocol 10→11, is an
  intra-era hard fork that "introduces no new transaction format" — official
  docs). On-chain milestone note: tx-parsing tooling must handle map bodies +
  tagged sets; and per CIP-167 the Dijkstra era drops the standalone `valid`
  bool (3-element standalone form, transitional 4-element decode with `true`
  only) — relevant when Dijkstra reaches mainnet.
- Optional audit-time step (marginal): compile `minswap-dex-v2@c3293ad` and diff
  script hashes against the deployed order script — the 451/451 byte-canonical
  match against LIVE orders already proves type compatibility with the deployed
  batcher.

## stdlib v4.0.0 migration (verified 2026-12-19)

- Migrated `contracts/aiken.toml` stdlib pin v3.0.0 → **v4.0.0** (latest; requires compiler v1.1.24 = our pin; v3.0.0 required only v1.1.19).
- The only breaking changes relevant here: multiasset type `Value` → `Assets` (mechanical rename applied across 4 files) and a `script_purpose.compare` ordering fix (unused by this project). Everything else additive (new `cardano/value` module, BLS primitives, `Tokens` alias).
- **Serialization proof**: all 84 contract tests green unchanged; the TS↔Aiken **wire vectors pass byte-identical** (regeneration produces zero diff) — the money shapes encode the same under v4 as under v3.
- **Hash impact**: vault script hash UNCHANGED (`0b42d370…` — the rename is type-level; compiled code byte-identical); adapter hash changed (`2b860b9e…` → `87a66b0c…` — stdlib function compilation differs). Minswap upstream re-verified still frozen at `c3293ad` (v2.0.0 release) — mirror remains current.

## Ledger facts behind the E30 config pin (verified 2026-12-19)

- **Outputs at a script address are free to create** — validators gate spending their
  inputs, not output creation. Anyone can plant a look-alike `Config`-datum UTxO
  (the E23 fact, applied to config). Consequence: a config reference input is
  NOT self-authenticating; its ledger identity must be pinned in unforgeable
  state (the victim allowance datum) — hence `AllowanceDatum.config_ref`.
- **Reference-input identity is on-chain visible**: Aiken `Transaction.reference_inputs`
  is `List<Input>`; each carries `output_reference: OutputReference { transaction_id,
  output_index }` — the pin compares directly against these fields (stdlib v3.0.0).
- **`Hash<alg, T> = ByteArray`** (aiken/crypto.ak type alias) — tx ids compare
  equal to plain ByteArrays; the datum field is a plain `ByteArray`.
- **Owner authority anchored to an allowance input**: owner actions require exactly
  one allowance-datum INPUT in the tx; the referenced config must match THAT
  allowance's pin; treasury (datum-less) inputs ride along in the same tx (their
  validator runs see the same anchor). Treasury-only owner txs fail closed until
  the Slice-3 beacon/token design (no unforgeable anchor exists otherwise without
  validator parameters — which would break the stable-vault-address invariant).

## Design decisions locked by these facts

1. **Placement trigger = spending a trigger UTxO at the adapter address** (not withdraw-zero): no stake registration needed for Slice-1; the adapter extracts its own hash from the trigger input's address credential. Self-sustaining cycle: every placement tx must output a replacement trigger ≥ the spent one.
2. **Withdraw handler reserved for Slice-2 cancellation** (OAMWithdrawScript canceller); OQ-1: devnet probe whether withdraw-zero requires stake registration — if yes, add a gated `publish` handler then.
3. **Vault datums are a single enum** (`VaultDatum.Config | Allowance`) so one typed `spend` parameter serves both; foreign datums skipped via constr guards.
4. **No ByteArray concatenation anywhere** — `AssetKey` records instead of units.