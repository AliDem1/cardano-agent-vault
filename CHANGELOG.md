# Changelog

All notable changes to this project. Format follows Keep-a-Changelog; the repo history is part of the audit trail.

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
- On-chain tx build/sign/submit wiring; devnet E2E; preprod attack replays & budget measurements; OQ-2 real-datum verification; OQ-3 validity-unit probe; cancellation (Slice-2); LP/claims (Slice-3); allowance-token authentication; audit; any mainnet deployment.