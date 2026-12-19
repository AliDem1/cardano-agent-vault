import assert from "node:assert/strict";
import { test } from "node:test";

import {
  bigIntToBytes,
  bytesToBigInt,
  cBool,
  cBytes,
  cConstr,
  cInt,
  cList,
  cOption,
  decode,
  encode,
  encodeHex,
  fromHex,
  toHex,
} from "../src/cbor.js";

// Golden vectors are PINNED by contracts/lib/encoding.test.ak (Aiken side)
// and cross-checked against CSL (@meshsdk/core-cst parseDatumCbor).
// See docs/VERIFIED_API_FACTS.md §CBOR.

test("golden: int 42", () => {
  assert.equal(encodeHex(cInt(42n)), "182a");
});

test("golden: bytes a1b2", () => {
  assert.equal(encodeHex(cBytes(fromHex("a1b2"))), "42a1b2");
});

test("golden: Aiken Some(42) = Constr(0,[42])", () => {
  assert.equal(encodeHex(cConstr(0, [cInt(42n)])), "d8799f182aff");
});

test("golden: Aiken None = Constr(1,[])", () => {
  assert.equal(encodeHex(cConstr(1, [])), "d87a80");
});

test("golden: tuple/list (1,2) = indefinite array", () => {
  assert.equal(encodeHex(cList([cInt(1n), cInt(2n)])), "9f0102ff");
});

test("golden: empty list = definite empty array", () => {
  assert.equal(encodeHex(cList([])), "80");
});

test("golden: bools are Constr-encoded (NOT f5/f4 — Plutus Data)", () => {
  // Verified against Aiken serialise(True)=d87a80, serialise(False)=d87980
  // and CSL parseDatumCbor: d87a80=Constr(1,[]), d87980=Constr(0,[]).
  assert.equal(encodeHex(cBool(true)), "d87a80");
  assert.equal(encodeHex(cBool(false)), "d87980");
});

test("decode rejects major type 7 (f4/f5 are not Plutus Data)", () => {
  assert.throws(() => decode(fromHex("f5")));
  assert.throws(() => decode(fromHex("f4")));
});

test("golden: Option helpers use the AIKEN convention", () => {
  assert.equal(encodeHex(cOption(cInt(42n))), "d8799f182aff");
  assert.equal(encodeHex(cOption(null)), "d87a80");
});

test("constr alt 7 uses compact tag 1280 (CSL-verified mapping)", () => {
  // CSL: alternativeToCompactCborTag(7n) === 1280n; tag 1280 = d9 05 00
  assert.equal(encodeHex(cConstr(7, [cInt(1n)])), "d905009f01ff");
});

test("constr alts 0..6 tags 121..127", () => {
  const expect = ["d87980", "d87a80", "d87b80", "d87c80", "d87d80", "d87e80", "d87f80"];
  for (let alt = 0; alt <= 6; alt++) {
    assert.equal(encodeHex(cConstr(alt, [])), expect[alt], `alt ${alt}`);
  }
});

test("int widths: boundary values round-trip", () => {
  const values = [
    0n, 1n, 23n, 24n, 255n, 256n, 65535n, 65536n,
    4294967295n, 4294967296n, 45000000000n, // 45B lovelace = total ADA supply
    -1n, -24n, -256n, -45000000000n,
  ];
  for (const v of values) {
    const enc = encode(cInt(v));
    assert.deepEqual(decode(enc), { t: "int", v }, `round-trip ${v}`);
  }
});

test("int width prefixes", () => {
  assert.equal(encodeHex(cInt(23n)), "17");
  assert.equal(encodeHex(cInt(24n)), "1818");
  assert.equal(encodeHex(cInt(256n)), "190100");
  assert.equal(encodeHex(cInt(257n)), "190101");
  assert.equal(encodeHex(cInt(-1n)), "20");
  assert.equal(encodeHex(cInt(-24n)), "37");
});

test("nested structure round-trip", () => {
  // Constr(0, [ bytes, list[constr(1,[int])], bool ])
  const v = cConstr(0, [
    cBytes(fromHex("1122")),
    cList([cConstr(1, [cInt(7n)]), cList([], false)]),
    cBool(false),
  ]);
  assert.deepEqual(decode(encode(v)), v);
});

test("decode rejects trailing bytes", () => {
  assert.throws(() => decode(Uint8Array.from([0x18, 0x2a, 0x00])));
});

test("decode rejects indefinite-length bytes", () => {
  assert.throws(() => decode(fromHex("5fff")));
});

test("bytes helpers round-trip with widths", () => {
  for (const v of [0n, 1n, 255n, 256n, 2n ** 64n - 1n]) {
    const b = bigIntToBytes(v, 8);
    assert.equal(bytesToBigInt(b), v, `width 8: ${v}`);
  }
  assert.throws(() => bigIntToBytes(2n ** 64n, 8));
  assert.throws(() => bigIntToBytes(-1n));
});

test("hex helpers", () => {
  assert.equal(toHex(fromHex("deadbeef")), "deadbeef");
  assert.throws(() => fromHex("abc")); // odd length
  assert.throws(() => fromHex("zz")); // invalid characters must throw, never silently zero-fill
  assert.throws(() => fromHex("0a1z"));
});