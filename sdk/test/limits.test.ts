import assert from "node:assert/strict";
import { test } from "node:test";

import { AllowanceDatum, ConfigDatum, assetKeyHex, fromHex } from "../src/index.js";
import { SpendProposal, checkAgentSpend, projectedWindowSpent } from "../src/limits.js";

const h = (s: string): Uint8Array => fromHex(s);
const ADA = { policyId: new Uint8Array(0), assetName: new Uint8Array(0) };
const TOKEN = { policyId: h("0a11c3"), assetName: h("0bee") };
const ADA_HEX = assetKeyHex(ADA);
const TOKEN_HEX = assetKeyHex(TOKEN);

function fixtureConfig(overrides: Partial<ConfigDatum> = {}): ConfigDatum {
  return {
    owners: [h("bb")],
    threshold: 1n,
    adapters: [{ adapterScript: h("dd"), orderScript: h("ee") }],
    paused: false,
    ...overrides,
  };
}

function fixtureAllowance(overrides: Partial<AllowanceDatum> = {}): AllowanceDatum {
  return {
    agent: h("aa"),
    vaultScript: h("11"),
    txCaps: [{ key: ADA, cap: 50_000_000n }],
    windowCap: [{ key: ADA, cap: 100_000_000n }],
    windowStart: 1_000n,
    windowEnd: 2_000n,
    windowSpent: [],
    maxFee: 200_000n,
    grants: [],
    configRef: [h("1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef"), 1n],
    ...overrides,
  };
}

function proposal(overrides: Partial<SpendProposal> = {}): SpendProposal {
  return {
    outflows: new Map([[ADA_HEX, 10_000_000n]]),
    fee: 170_000n,
    validityStart: 1_000n,
    validityEnd: 1_500n,
    ...overrides,
  };
}

const codes = (f: { code: string }[]): string[] => f.map((x) => x.code);

test("valid proposal passes clean", () => {
  assert.deepEqual(checkAgentSpend(fixtureAllowance(), fixtureConfig(), proposal()), []);
});

test("paused vault denies", () => {
  const f = checkAgentSpend(fixtureAllowance(), fixtureConfig({ paused: true }), proposal());
  assert.ok(codes(f).includes("PAUSED"));
});

test("validity outside window denies", () => {
  const f = checkAgentSpend(fixtureAllowance(), fixtureConfig(), proposal({ validityEnd: 5_000n }));
  assert.ok(codes(f).includes("WINDOW_VIOLATION"));
  const f2 = checkAgentSpend(fixtureAllowance(), fixtureConfig(), proposal({ validityStart: 0n }));
  assert.ok(codes(f2).includes("WINDOW_VIOLATION"));
});

test("malformed allowance window denies", () => {
  const f = checkAgentSpend(
    fixtureAllowance({ windowStart: 2_000n, windowEnd: 1_000n }),
    fixtureConfig(),
    proposal(),
  );
  assert.ok(codes(f).includes("WINDOW_MALFORMED"));
});

test("fee over max_fee denies", () => {
  const f = checkAgentSpend(fixtureAllowance(), fixtureConfig(), proposal({ fee: 999_999n }));
  assert.ok(codes(f).includes("FEE_CAP"));
});

test("ADA outflow without ADA cap entry denies (Gendo rule)", () => {
  const f = checkAgentSpend(
    fixtureAllowance({ txCaps: [], windowCap: [{ key: ADA, cap: 100_000_000n }] }),
    fixtureConfig(),
    proposal(),
  );
  assert.ok(codes(f).includes("ADA_CAP_MISSING"));
});

test("tx cap exceeded denies", () => {
  const f = checkAgentSpend(
    fixtureAllowance({ txCaps: [{ key: ADA, cap: 5_000_000n }], windowCap: [{ key: ADA, cap: 10_000_000n }] }),
    fixtureConfig(),
    proposal(),
  );
  assert.ok(codes(f).includes("TX_CAP_EXCEEDED"));
});

test("window cap exceeded (accumulated) denies", () => {
  const f = checkAgentSpend(
    fixtureAllowance({
      txCaps: [{ key: ADA, cap: 50_000_000n }],
      windowCap: [{ key: ADA, cap: 100_000_000n }],
      windowSpent: [{ key: ADA, cap: 95_000_000n }],
    }),
    fixtureConfig(),
    proposal(), // 95M + 10M = 105M > 100M
  );
  assert.ok(codes(f).includes("WINDOW_CAP_EXCEEDED"));
});

test("unknown token outflow without cap entry denies", () => {
  const f = checkAgentSpend(fixtureAllowance(), fixtureConfig(), proposal({
    outflows: new Map([[ADA_HEX, 1_000_000n], [TOKEN_HEX, 5n]]),
  }));
  assert.ok(codes(f).includes("CAP_MISSING"));
});

test("invariant: tx cap above window cap is flagged", () => {
  const f = checkAgentSpend(
    fixtureAllowance({
      txCaps: [{ key: ADA, cap: 150_000_000n }],
      windowCap: [{ key: ADA, cap: 100_000_000n }],
    }),
    fixtureConfig(),
    proposal({ outflows: new Map() }),
  );
  assert.ok(codes(f).includes("INVARIANT_TX_GT_WINDOW"));
});

test("invariant: tx cap without window entry is flagged", () => {
  const f = checkAgentSpend(
    fixtureAllowance({ txCaps: [{ key: TOKEN, cap: 5n }], windowCap: [{ key: ADA, cap: 1n }] }),
    fixtureConfig(),
    proposal(),
  );
  assert.ok(codes(f).includes("INVARIANT_MISSING_WINDOW_CAP"));
});

test("negative outflow is flagged; zero outflow is a no-op (chain parity)", () => {
  // Negative delta = value creation → validator rejects (no_creation).
  const neg = checkAgentSpend(fixtureAllowance(), fixtureConfig(), proposal({
    outflows: new Map([[ADA_HEX, -1n]]),
  }));
  assert.ok(codes(neg).includes("NONPOSITIVE_OUTFLOW"));
  // Zero delta = no outflow → validator excludes it (no cap needed) and
  // accepts; the mirror must NOT flag it (differential-test parity).
  const zero = checkAgentSpend(fixtureAllowance(), fixtureConfig(), proposal({
    outflows: new Map([[ADA_HEX, 0n]]),
  }));
  assert.deepEqual(codes(zero), []);
});

test("projectedWindowSpent merges old + delta (validator parity)", () => {
  const a = fixtureAllowance({ windowSpent: [{ key: ADA, cap: 5_000_000n }] });
  const projected = projectedWindowSpent(a, new Map([[ADA_HEX, 10_000_000n], [TOKEN_HEX, 7n]]));
  const byHex = new Map(projected.map((c) => [assetKeyHex(c.key), c.cap]));
  assert.equal(byHex.get(ADA_HEX), 15_000_000n);
  assert.equal(byHex.get(TOKEN_HEX), 7n);
});

test("projectedWindowSpent drops zero deltas", () => {
  const a = fixtureAllowance();
  const projected = projectedWindowSpent(a, new Map([[ADA_HEX, 0n]]));
  assert.deepEqual(projected, []);
});
test("boundary exactness: == caps/fee pass, +1 flags — 1:1 mirror-chain parity (mutation-proven 0.3.16)", () => {
  // Chain rules are INCLUSIVE: tx_caps_ok `d.cap <= c`, fee `tx.fee <= max_fee`,
  // window `already + d.cap <= w`. The mirror must flag ONLY strictly-over —
  // any off-by-one on either side diverges from the validator. The exact case
  // catches `>`-flips (T2); the +1 case catches `+1n` weakenings (T1/T3).
  const allow = fixtureAllowance({
    txCaps: [{ key: ADA, cap: 10_000_000n }],
    windowCap: [{ key: ADA, cap: 20_000_000n }],
    windowSpent: [{ key: ADA, cap: 10_000_000n }],
    maxFee: 200_000n,
  });
  const exact = checkAgentSpend(
    allow,
    fixtureConfig(),
    proposal({ outflows: new Map([[ADA_HEX, 10_000_000n]]), fee: 200_000n }),
  );
  assert.deepEqual(exact, []);
  const over = checkAgentSpend(
    allow,
    fixtureConfig(),
    proposal({ outflows: new Map([[ADA_HEX, 10_000_001n]]), fee: 200_001n }),
  );
  const c = codes(over);
  assert.ok(c.includes("TX_CAP_EXCEEDED"));
  assert.ok(c.includes("WINDOW_CAP_EXCEEDED"));
  assert.ok(c.includes("FEE_CAP"));
});
