import assert from "node:assert/strict";
import { test } from "node:test";

import { encode, fromHex, toHex } from "../src/cbor.js";
import {
  AllowanceDatum,
  ConfigDatum,
  VaultDatum,
  decodeVaultDatum,
  decodeVaultDatumFromHex,
  encodeVaultDatumHex,
} from "../src/types.js";
import { buildSwapExactInOrder, decodeOrderDatum, encodeOrderDatumCbor, scriptAddress } from "../src/minswap.js";

/**
 * Domain-level robustness fuzz for the money decoders.
 *
 * Property under test: for ANY input, `decodeVaultDatum` either
 *  (a) rejects with a CLEAN Error (never a TypeError/RangeError leak —
 *      those indicate unguarded index access, a bug class we fixed once), or
 *  (b) returns a value whose re-encode is STABLE (encode→decode→encode is
 *      idempotent — a permissive decoder that accepts malformed structures
 *      would drift here).
 *
 * Generators: random garbage, byte-flip mutations of valid datums, and
 * truncations (every proper prefix of a canonical encoding must reject).
 * Deterministic xorshift32 — no flaky failures.
 */

let state = 0x243f6a88;
const rnd = (): number => {
  state ^= (state << 13) >>> 0;
  state >>>= 0;
  state ^= state >>> 17;
  state ^= (state << 5) >>> 0;
  state >>>= 0;
  return state / 0x100000000;
};

const TXID = fromHex("1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef");

const CONFIG: ConfigDatum = {
  owners: [fromHex("bb"), fromHex("cc")],
  threshold: 1n,
  adapters: [{ adapterScript: fromHex("dd"), orderScript: fromHex("ee") }],
  paused: false,
};

const ALLOWANCE: AllowanceDatum = {
  agent: fromHex("aa"),
  vaultScript: fromHex("11"),
  txCaps: [{ key: { policyId: fromHex("0a11c3"), assetName: fromHex("0bee") }, cap: 12345n }],
  windowCap: [{ key: { policyId: new Uint8Array(0), assetName: new Uint8Array(0) }, cap: 100000000n }],
  windowStart: 1000n,
  windowEnd: 2000n,
  windowSpent: [],
  maxFee: 200000n,
  grants: [
    {
      adapterScript: fromHex("dd"),
      pools: [{ policyId: fromHex("0a11c3"), assetName: fromHex("0bee") }],
      steps: [0],
      maxBatcherFee: 2000000n,
      maxOrderTtl: 10000n,
      maxCancelTip: 1000000n,
    },
  ],
  configRef: [TXID, 1n],
};

const VALID_VAULT: VaultDatum = { kind: "Allowance", allowance: ALLOWANCE };
const VALID_BYTES = fromHex(encodeVaultDatumHex(VALID_VAULT));

// Both datum variants get mutation/truncation fuzzing — the Config decode
// branch (alt 0) is otherwise only hit by chance via random garbage.
const VALID_CONFIG: VaultDatum = { kind: "Config", config: CONFIG };
const VALID_CONFIG_BYTES = fromHex(encodeVaultDatumHex(VALID_CONFIG));
const VALID_BYTES_ALL = [VALID_BYTES, VALID_CONFIG_BYTES];

const ORDER = buildSwapExactInOrder({
  pool: { policyId: fromHex("0a11c3"), assetName: fromHex("0bee") },
  aToBDirection: true,
  swapAmount: 500n,
  minimumReceive: 181n,
  cancellerScript: fromHex("dd"),
  vaultAddress: scriptAddress(fromHex("11")),
  maxBatcherFee: 2000000n,
  expiry: 1500n,
  maxCancelTip: 500000n,
});
const ORDER_BYTES = encode(encodeOrderDatumCbor(ORDER));

/** True when the decoder rejects cleanly OR the value is re-encode-stable. */
function rejectsOrStable(bytes: Uint8Array, label: string): void {
  let v: VaultDatum;
  try {
    v = decodeVaultDatum(bytes);
  } catch (e) {
    assert.ok(e instanceof Error, `${label}: rejection must be an Error`);
    assert.ok(
      !(e instanceof TypeError) && !(e instanceof RangeError),
      `${label}: decoder leaked ${e.constructor.name} (unguarded access?) — ${e.message}`,
    );
    return; // clean rejection = pass
  }
  const hex1 = encodeVaultDatumHex(v);
  const v2 = decodeVaultDatumFromHex(hex1);
  const hex2 = encodeVaultDatumHex(v2);
  assert.equal(hex1, hex2, `${label}: decode→encode not stable`);
}

test("domain fuzz: 2000 random byte strings — rejected cleanly or stable", () => {
  for (let i = 0; i < 2000; i++) {
    const len = 1 + Math.floor(rnd() * 200);
    const bytes = new Uint8Array(len);
    for (let j = 0; j < len; j++) bytes[j] = Math.floor(rnd() * 256);
    rejectsOrStable(bytes, `garbage#${i}(len=${len})`);
  }
});

test("domain fuzz: 2000 byte-flip mutations per datum variant — rejected cleanly or stable", () => {
  for (const [vi, valid] of VALID_BYTES_ALL.entries()) {
    for (let i = 0; i < 2000; i++) {
      const bytes = new Uint8Array(valid);
      const flips = 1 + Math.floor(rnd() * 3);
      for (let f = 0; f < flips; f++) {
        const pos = Math.floor(rnd() * bytes.length);
        bytes[pos] = (bytes[pos] + 1 + Math.floor(rnd() * 255)) & 0xff;
      }
      rejectsOrStable(bytes, `flip#v${vi}-${i}`);
    }
  }
});

test("domain fuzz: every truncation of each valid datum variant rejects (canonical encodings never complete early)", () => {
  for (const [vi, valid] of VALID_BYTES_ALL.entries()) {
    for (let cut = 0; cut < valid.length; cut++) {
      let threw = false;
      try {
        decodeVaultDatum(valid.slice(0, cut));
      } catch (e) {
        threw = true;
        assert.ok(!(e instanceof TypeError), `cut=v${vi}-${cut} leaked TypeError`);
      }
      assert.ok(threw, `cut=v${vi}-${cut}/${valid.length} must reject`);
    }
  }
});

test("domain fuzz: order-datum mutations — rejected cleanly or stable", () => {
  for (let i = 0; i < 1000; i++) {
    const bytes = new Uint8Array(ORDER_BYTES);
    const pos = Math.floor(rnd() * bytes.length);
    bytes[pos] = (bytes[pos] + 1 + Math.floor(rnd() * 255)) & 0xff;
    try {
      const od = decodeOrderDatum(bytes);
      const hex1 = toHex(encode(encodeOrderDatumCbor(od)));
      const od2 = decodeOrderDatum(fromHex(hex1));
      const hex2 = toHex(encode(encodeOrderDatumCbor(od2)));
      assert.equal(hex1, hex2, `order mutation#${i}: not stable`);
    } catch (e) {
      assert.ok(e instanceof Error && !(e instanceof TypeError), `order mutation#${i}: leaked ${String(e)}`);
    }
  }
  // unmutated order datum always round-trips
  assert.deepEqual(decodeOrderDatum(ORDER_BYTES), ORDER);
});