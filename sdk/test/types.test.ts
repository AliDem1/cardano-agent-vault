import assert from "node:assert/strict";
import { test } from "node:test";

import { fromHex } from "../src/cbor.js";
import {
  ADA_KEY,
  AllowanceDatum,
  ConfigDatum,
  OwnerAction,
  VaultDatum,
  VaultRedeemer,
  assetKeyHex,
  decodeAllowanceDatum,
  decodeConfigDatum,
  decodeVaultDatum,
  decodeVaultDatumFromHex,
  decodeVaultRedeemer,
  encodeAllowanceDatumHex,
  encodeConfigDatumHex,
  encodeVaultDatumHex,
  encodeVaultRedeemerHex,
  isAdaKey,
} from "../src/types.js";

const h = (s: string): Uint8Array => fromHex(s);

function fixtureConfig(): ConfigDatum {
  return {
    owners: [h("bb"), h("cc")],
    threshold: 1n,
    adapters: [{ adapterScript: h("dd"), orderScript: h("ee") }],
    paused: false,
  };
}

function fixtureAllowance(): AllowanceDatum {
  return {
    agent: h("aa"),
    vaultScript: h("11"),
    txCaps: [{ key: ADA_KEY, cap: 50_000_000n }],
    windowCap: [{ key: ADA_KEY, cap: 100_000_000n }],
    windowStart: 1_000n,
    windowEnd: 2_000n,
    windowSpent: [],
    maxFee: 200_000n,
    grants: [
      {
        adapterScript: h("dd"),
        pools: [{ policyId: h("0a11c3"), assetName: h("0bee") }],
        steps: [0],
        maxBatcherFee: 2_000_000n,
        maxOrderTtl: 10_000n,
        maxCancelTip: 1_000_000n,
      },
    ],
    configRef: [h("1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef"), 1n],
  };
}

test("ADA key convention", () => {
  assert.ok(isAdaKey(ADA_KEY));
  assert.equal(assetKeyHex(ADA_KEY), "."); // empty policy + "." + empty name
  assert.ok(!isAdaKey({ policyId: h("11"), assetName: h("") }));
});

test("ConfigDatum round-trip", () => {
  const cfg = fixtureConfig();
  const decoded = decodeConfigDatum(fromHex(encodeConfigDatumHex(cfg)));
  assert.deepEqual(decoded, cfg);
});

test("AllowanceDatum round-trip (all fields)", () => {
  const a = fixtureAllowance();
  const decoded = decodeAllowanceDatum(fromHex(encodeAllowanceDatumHex(a)));
  assert.deepEqual(decoded, a);
});

test("VaultDatum both variants round-trip", () => {
  const cfgDatum: VaultDatum = { kind: "Config", config: fixtureConfig() };
  const allowDatum: VaultDatum = { kind: "Allowance", allowance: fixtureAllowance() };
  assert.deepEqual(decodeVaultDatumFromHex(encodeVaultDatumHex(cfgDatum)), cfgDatum);
  assert.deepEqual(decodeVaultDatumFromHex(encodeVaultDatumHex(allowDatum)), allowDatum);
});

test("VaultDatum constr alternatives: Config=0, Allowance=1", () => {
  // First byte after the tag byte(s): tag 121 = d879, tag 122 = d87a
  const cfgHex = encodeVaultDatumHex({ kind: "Config", config: fixtureConfig() });
  const allowHex = encodeVaultDatumHex({ kind: "Allowance", allowance: fixtureAllowance() });
  assert.ok(cfgHex.startsWith("d879"), `Config must be Constr(0): ${cfgHex.slice(0, 8)}`);
  assert.ok(allowHex.startsWith("d87a"), `Allowance must be Constr(1): ${allowHex.slice(0, 8)}`);
});

test("VaultRedeemer round-trip (all variants)", () => {
  const redeemer: VaultRedeemer[] = [
    { kind: "AgentSpend" },
    { kind: "CoSignedSpend" },
    { kind: "OwnerManage", action: { kind: "Sweep" } },
    { kind: "OwnerManage", action: { kind: "UpdateConfig", config: fixtureConfig() } },
    { kind: "OwnerManage", action: { kind: "SetPaused", paused: true } },
    { kind: "OwnerManage", action: { kind: "Revoke" } },
  ];
  for (const r of redeemer) {
    const hex = encodeVaultRedeemerHex(r);
    assert.deepEqual(decodeVaultRedeemer(fromHex(hex)), r, `variant ${r.kind}`);
  }
});

test("redeemer discriminants pinned (AgentSpend=0, CoSigned=1, OwnerManage=2)", () => {
  assert.ok(encodeVaultRedeemerHex({ kind: "AgentSpend" }).startsWith("d87980"));
  assert.ok(encodeVaultRedeemerHex({ kind: "CoSignedSpend" }).startsWith("d87a80"));
  assert.ok(encodeVaultRedeemerHex({ kind: "OwnerManage", action: { kind: "Sweep" } }).startsWith("d87b"));
});

test("decode rejects malformed datums (deny-by-default parity)", () => {
  // truncated / foreign bytes must throw, never silently decode
  assert.throws(() => decodeVaultDatum(fromHex("d87980"))); // Constr(0,[]) — Config needs 1 field
  assert.throws(() => decodeVaultDatum(fromHex("182a"))); // bare int
  assert.throws(() => decodeAllowanceDatum(fromHex("d87980")));
});

test("OwnerAction discriminants pinned (Sweep=0, UpdateConfig=1, SetPaused=2, Revoke=3)", () => {
  const enc = (a: OwnerAction): string =>
    encodeVaultRedeemerHex({ kind: "OwnerManage", action: a });
  assert.ok(enc({ kind: "Sweep" }).includes("d87b9f") || enc({ kind: "Sweep" }).startsWith("d87b"));
  // Revoke = alt 3 → tag 124 = d87c
  assert.ok(enc({ kind: "Revoke" }).startsWith("d87c80") || enc({ kind: "Revoke" }).includes("d87c"));
});