import assert from "node:assert/strict";
import { test } from "node:test";

import { cBool, cConstr, cInt, decode, encode, fromHex, toHex } from "../src/cbor.js";
import {
  ADA_KEY,
  MAddress,
  MOrderDatum,
  MOrderStep,
  assetKeyHex,
} from "../src/index.js";
import {
  buildSwapExactInOrder,
  decOrderStepCbor,
  decodeAddressCbor,
  decodeOrderDatum,
  encOrderStepCbor,
  encodeAddressCbor,
  encodeOrderDatumCbor,
  scriptAddress,
  swapExactInDelta,
} from "../src/minswap.js";

const h = (s: string): Uint8Array => fromHex(s);
const POOL = { policyId: h("0a11c3"), assetName: h("0bee") };
const VAULT = scriptAddress(h("11"));
const ADAPTER = h("dd");

function fixtureOrder(): MOrderDatum {
  return buildSwapExactInOrder({
    pool: POOL,
    aToBDirection: true,
    swapAmount: 500n,
    minimumReceive: 181n,
    cancellerScript: ADAPTER,
    vaultAddress: VAULT,
    maxBatcherFee: 2_000_000n,
    expiry: 1_500n,
    maxCancelTip: 500_000n,
  });
}

test("buildSwapExactInOrder produces a rule-legal datum", () => {
  const od = fixtureOrder();
  assert.equal(od.canceller.kind, "OAMWithdrawScript");
  assert.deepEqual((od.canceller as { scriptHash: Uint8Array }).scriptHash, ADAPTER);
  assert.deepEqual(od.successReceiver, VAULT);
  assert.deepEqual(od.refundReceiver, VAULT);
  assert.equal(od.step.kind, "SwapExactIn");
  if (od.step.kind === "SwapExactIn") {
    assert.equal(od.step.killable, true);
    assert.equal(od.step.aToBDirection, true);
    assert.deepEqual(od.step.swapAmountOption, { kind: "SAOSpecificAmount", swapAmount: 500n });
  }
  assert.deepEqual(od.expirySettingOpt, [1_500n, 500_000n]);
});

test("order datum encode → decode round-trip", () => {
  const od = fixtureOrder();
  const decoded = decodeOrderDatum(encode(encodeOrderDatumCbor(od)));
  assert.deepEqual(decoded, od);
});

test("order datum with SAOAll + no expiry round-trips", () => {
  const od = buildSwapExactInOrder({
    pool: POOL,
    aToBDirection: false,
    swapAmount: null,
    minimumReceive: 0n,
    cancellerScript: ADAPTER,
    vaultAddress: VAULT,
    maxBatcherFee: 1_000_000n,
    expiry: 0n,
    maxCancelTip: 0n,
  });
  const decoded = decodeOrderDatum(encode(encodeOrderDatumCbor(od)));
  assert.deepEqual(decoded, od);
  if (decoded.step.kind === "SwapExactIn") {
    assert.equal(decoded.step.swapAmountOption.kind, "SAOAll");
  }
});

test("OrderStep discriminant tags: SwapExactIn=0 (d879), PartialSwap=7 (d90500), Donation=10 (d90503)", () => {
  const od = fixtureOrder();
  const swapIn = od.step;
  const partialSwap = {
    kind: "PartialSwap" as const, aToBDirection: true, totalSwapAmount: 1n,
    ioRatioNumerator: 1n, ioRatioDenominator: 2n, hops: 1n,
    minimumSwapAmountRequired: 1n, maxBatcherFeeEachTime: 1n,
  };
  assert.ok(toHex(encode(encOrderStepCbor(swapIn))).startsWith("d879"), "SwapExactIn = tag 121 (alt 0)");
  assert.ok(toHex(encode(encOrderStepCbor(partialSwap))).startsWith("d90500"), "PartialSwap = tag 1280 (alt 7)");
  assert.ok(toHex(encode(encOrderStepCbor({ kind: "Donation" as const }))).startsWith("d90503"), "Donation = tag 1283 (alt 10)");
});

// All 11 OrderStep variants × both amount-option sub-variants — the TS mirror
// must encode/decode every shape Minswap can put on-chain (OQ-2 readiness:
// real datums contain arbitrary variants; a silent mis-decode is the danger).
const ALL_STEP_FIXTURES: MOrderStep[] = [
  { kind: "SwapExactIn", aToBDirection: true, swapAmountOption: { kind: "SAOSpecificAmount", swapAmount: 100n }, minimumReceive: 1n, killable: true },
  { kind: "StopLoss", aToBDirection: false, swapAmountOption: { kind: "SAOAll", deductedAmount: 0n }, stopLossReceive: 2n },
  { kind: "OCO", aToBDirection: true, swapAmountOption: { kind: "SAOSpecificAmount", swapAmount: 3n }, minimumReceive: 4n, stopLossReceive: 5n, killable: true },
  { kind: "SwapExactOut", aToBDirection: false, maximumSwapAmountOption: { kind: "SAOAll", deductedAmount: 6n }, expectedReceive: 7n, killable: false },
  { kind: "Deposit", depositAmountOption: { kind: "DAOSpecificAmount", a: 8n, b: 9n }, minimumLp: 10n, killable: true },
  { kind: "Deposit", depositAmountOption: { kind: "DAOAll", deductedA: 11n, deductedB: 12n }, minimumLp: 13n, killable: false },
  { kind: "Withdraw", withdrawalAmountOption: { kind: "WAOSpecificAmount", lpAmount: 14n }, minimumAssetA: 15n, minimumAssetB: 16n, killable: true },
  { kind: "Withdraw", withdrawalAmountOption: { kind: "WAOAll", deductedLp: 17n }, minimumAssetA: 18n, minimumAssetB: 19n, killable: false },
  { kind: "ZapOut", aToBDirection: true, withdrawalAmountOption: { kind: "WAOSpecificAmount", lpAmount: 20n }, minimumReceive: 21n, killable: true },
  { kind: "PartialSwap", aToBDirection: false, totalSwapAmount: 22n, ioRatioNumerator: 1n, ioRatioDenominator: 2n, hops: 3n, minimumSwapAmountRequired: 23n, maxBatcherFeeEachTime: 24n },
  { kind: "WithdrawImbalance", withdrawalAmountOption: { kind: "WAOAll", deductedLp: 25n }, ratioAssetA: 26n, ratioAssetB: 27n, minimumAssetA: 28n, killable: true },
  { kind: "SwapMultiRouting", routings: [{ lpAsset: POOL, aToBDirection: true }], swapAmountOption: { kind: "SAOSpecificAmount", swapAmount: 29n }, minimumReceive: 30n },
  { kind: "Donation" },
];

test("all 11 OrderStep variants round-trip (TS mirror fidelity)", () => {
  for (const s of ALL_STEP_FIXTURES) {
    const decoded = decOrderStepCbor(decode(encode(encOrderStepCbor(s))));
    assert.deepEqual(decoded, s, `variant ${s.kind}`);
  }
  assert.equal(ALL_STEP_FIXTURES.length, 13, "fixture set covers all 11 discriminants + option sub-variants");
});

test("OrderStep discriminant tags: all 11 (alt 0–6 → 121–127; alt 7–10 → 1280+)", () => {
  const expectedTags = [
    "d879", "d87a", "d87b", "d87c", "d87d", "d87e", "d87f", // alt 0–6
    "d90500", "d90501", "d90502", "d90503", // alt 7–10
  ];
  const byDiscriminant = new Map<string, MOrderStep>();
  for (const s of ALL_STEP_FIXTURES) if (!byDiscriminant.has(s.kind)) byDiscriminant.set(s.kind, s);
  const order = [
    "SwapExactIn", "StopLoss", "OCO", "SwapExactOut", "Deposit", "Withdraw", "ZapOut",
    "PartialSwap", "WithdrawImbalance", "SwapMultiRouting", "Donation",
  ];
  assert.equal(order.length, 11);
  order.forEach((kind, alt) => {
    const s = byDiscriminant.get(kind);
    assert.ok(s, `fixture missing for ${kind}`);
    const hex = toHex(encode(encOrderStepCbor(s!)));
    assert.ok(hex.startsWith(expectedTags[alt]), `${kind}: expected tag ${expectedTags[alt]}, got ${hex.slice(0, 6)}`);
  });
});

test("expiry Option uses the AIKEN convention (Some=Constr0, None=Constr1)", () => {
  const od = fixtureOrder();
  const someHex = toHex(encode(encodeOrderDatumCbor(od)));
  // Aiken Some = tag 121 (d879…); the ledger standard would be d87a — assert ours.
  // The expiry field is last: find the None-encoding helper bytes directly.
  const noneOrder: MOrderDatum = { ...od, expirySettingOpt: null };
  const noneHex = toHex(encode(encodeOrderDatumCbor(noneOrder)));
  assert.notEqual(someHex, noneHex);
  // last field = None expiry (d87a80), then the enclosing indefinite-array break (ff)
  assert.ok(noneHex.endsWith("d87a80ff"), `None expiry must end d87a80ff, got …${noneHex.slice(-10)}`);
});

test("addresses: script round-trip; discriminants pinned (Script=Constr1, VK=Constr0)", () => {
  const decoded = decodeAddressCbor(encodeAddressCbor(VAULT));
  assert.deepEqual(decoded, VAULT);
  const vk: MAddress = { payment: { kind: "VerificationKey", hash: h("99") }, stake: null };
  assert.deepEqual(decodeAddressCbor(encodeAddressCbor(vk)), vk);
  const ptr: MAddress = {
    payment: { kind: "Script", hash: h("11") },
    stake: { kind: "Pointer", slot: 1n, txIndex: 2n, certIndex: 3n },
  };
  assert.deepEqual(decodeAddressCbor(encodeAddressCbor(ptr)), ptr);
  // script credential = Constr(1) → tag 122 → d87a
  assert.ok(toHex(encode(encodeAddressCbor(VAULT))).includes("d87a"), "Script credential tag 122");
});

test("AMM formula: SwapExactIn matches the documented math", () => {
  // Δy = (fd−fn)·Δx·y0 / (x0·fd + (fd−fn)·Δx)
  // reserves 1000/2000, fee 30/10000 (0.3%), Δx 100:
  // num = 9970·100·2000 = 1_994_000_000; den = 1000·10000 + 9970·100 = 10_997_000
  // → floor(181.32…) = 181
  assert.equal(swapExactInDelta(1000n, 2000n, 30n, 10000n, 100n), 181n);
  // monotonicity: bigger input → bigger output
  const out1 = swapExactInDelta(1000n, 2000n, 30n, 10000n, 100n);
  const out2 = swapExactInDelta(1000n, 2000n, 30n, 10000n, 200n);
  assert.ok(out2 > out1);
  // zero/negative inputs rejected
  assert.throws(() => swapExactInDelta(0n, 2000n, 30n, 10000n, 100n));
  assert.throws(() => swapExactInDelta(1000n, 2000n, 30n, 10000n, 0n));
  assert.throws(() => swapExactInDelta(1000n, 2000n, 10000n, 10000n, 100n));
});

test("builder rejects non-positive specific amounts", () => {
  assert.throws(() =>
    buildSwapExactInOrder({
      pool: POOL, aToBDirection: true, swapAmount: 0n, minimumReceive: 1n,
      cancellerScript: ADAPTER, vaultAddress: VAULT, maxBatcherFee: 1n,
      expiry: 1n, maxCancelTip: 1n,
    }),
  );
});

test("asset key helper consistency", () => {
  assert.equal(assetKeyHex(POOL), "0a11c3.0bee");
  // ADA convention: empty policy + empty name → "." (empty.hex + "." + empty.hex)
  assert.equal(assetKeyHex(ADA_KEY), ".");
});