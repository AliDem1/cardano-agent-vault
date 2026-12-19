import assert from "node:assert/strict";
import { test } from "node:test";

import { fromHex } from "../src/cbor.js";
import {
  decodeAllowanceDatum,
  decodeVaultRedeemer,
  encodeAllowanceDatumHex,
  encodeVaultRedeemerHex,
} from "../src/types.js";
import {
  InputError,
  allowanceFromJson,
  allowanceToJson,
  configFromJson,
  configToJson,
  outflowsFromJson,
  redeemerFromJson,
} from "../src/jsonio.js";

const TXID = "1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef";

const CONFIG_JSON = {
  owners: ["bb", "cc"],
  threshold: "1",
  adapters: [{ adapterScript: "dd", orderScript: "ee" }],
  paused: false,
};

const ALLOWANCE_JSON = {
  agent: "aa",
  vaultScript: "11",
  txCaps: [
    { key: { policyId: "0a11c3", assetName: "0bee" }, cap: "12345" },
    { key: { policyId: "", assetName: "" }, cap: "50000000" },
  ],
  windowCap: [{ key: { policyId: "", assetName: "" }, cap: "100000000" }],
  windowStart: "1000",
  windowEnd: "2000",
  windowSpent: [{ key: { policyId: "0a11c3", assetName: "0bee" }, cap: "111" }],
  maxFee: "200000",
  grants: [
    {
      adapterScript: "dd",
      pools: [{ policyId: "0a11c3", assetName: "0bee" }],
      steps: [0],
      maxBatcherFee: "2000000",
      maxOrderTtl: "10000",
      maxCancelTip: "1000000",
    },
  ],
  configRef: [TXID, "1"],
};

test("config JSON → domain → JSON round-trip is the identity", () => {
  const c = configFromJson(CONFIG_JSON);
  assert.deepEqual(configToJson(c), CONFIG_JSON);
});

test("allowance JSON → domain → JSON round-trip is the identity", () => {
  const a = allowanceFromJson(ALLOWANCE_JSON);
  assert.deepEqual(allowanceToJson(a), ALLOWANCE_JSON);
});

test("allowance JSON path == hex path (JSON → CBOR → decode is field-identical)", () => {
  const a = allowanceFromJson(ALLOWANCE_JSON);
  const decoded = decodeAllowanceDatum(fromHex(encodeAllowanceDatumHex(a)));
  assert.deepEqual(decoded, a);
});

test("redeemer JSON: every variant parses + hex round-trips; unknown kinds rejected", () => {
  const redeemers = [
    { kind: "AgentSpend" },
    { kind: "CoSignedSpend" },
    { kind: "OwnerManage", action: { kind: "Sweep" } },
    { kind: "OwnerManage", action: { kind: "UpdateConfig", config: CONFIG_JSON } },
    { kind: "OwnerManage", action: { kind: "SetPaused", paused: true } },
    { kind: "OwnerManage", action: { kind: "Revoke" } },
  ];
  for (const r of redeemers) {
    const parsed = redeemerFromJson(r);
    assert.deepEqual(decodeVaultRedeemer(fromHex(encodeVaultRedeemerHex(parsed))), parsed);
  }
  assert.throws(() => redeemerFromJson({ kind: "Nope" }), InputError);
  assert.throws(() => redeemerFromJson({ kind: "OwnerManage", action: { kind: "Nope" } }), InputError);
  assert.throws(() => redeemerFromJson({ kind: "OwnerManage" }), InputError);
});

test("strict input rejection (InputError, never silent)", () => {
  assert.throws(() => configFromJson({ ...CONFIG_JSON, threshold: "0" }), InputError);
  assert.throws(() => configFromJson({ ...CONFIG_JSON, owners: [] }), InputError);
  assert.throws(() => configFromJson({ ...CONFIG_JSON, threshold: "3" }), InputError); // > owners
  assert.throws(() => allowanceFromJson({ ...ALLOWANCE_JSON, windowStart: "3000" }), InputError); // start >= end
  assert.throws(() => allowanceFromJson({ ...ALLOWANCE_JSON, configRef: [TXID.slice(0, 62), "1"] }), InputError); // short txId
  assert.throws(() => allowanceFromJson({ ...ALLOWANCE_JSON, configRef: [TXID, "-1"] }), InputError); // negative index
  assert.throws(() => allowanceFromJson({ ...ALLOWANCE_JSON, configRef: TXID }), InputError); // not an array
  assert.throws(() => allowanceFromJson({ ...ALLOWANCE_JSON, agent: "gg" }), InputError); // invalid hex
  assert.throws(() => outflowsFromJson({ ".": "not-a-number" }), InputError);
});

test("outflows JSON parses to Map<string, bigint>", () => {
  const m = outflowsFromJson({ ".": "1000", "0a11c3.0bee": "5" });
  assert.equal(m.get("."), 1000n);
  assert.equal(m.get("0a11c3.0bee"), 5n);
});

test("outflows keys normalize to canonical lowercase (cap-match parity with the chain)", () => {
  // The on-chain rules compare asset bytes (case-free); the mirror keys caps
  // by canonical assetKeyHex (lowercase). Uppercase input keys must normalize,
  // not produce false CAP_MISSING rejections (verified divergence bug).
  const m = outflowsFromJson({ ".": "1", "0A11C3.0BEE": "2", "DeAdBeEf.00": "3" });
  assert.equal(m.get("."), 1n);
  assert.equal(m.get("0a11c3.0bee"), 2n);
  assert.equal(m.get("deadbeef.00"), 3n);
  assert.equal(m.size, 3);
});

test("outflows case-variant collisions SUM (never silently drop a quantity)", () => {
  const m = outflowsFromJson({ "0A11C3.0BEE": "100", "0a11c3.0bee": "50" });
  assert.equal(m.size, 1);
  assert.equal(m.get("0a11c3.0bee"), 150n);
});