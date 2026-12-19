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

test("int range: ≥ 2^64 throws (never silently truncates — verified bug class)", () => {
  // CBOR's 8-byte field caps at 2^64−1; the Plutus Data subset has no bignum.
  assert.equal(encodeHex(cInt(2n ** 64n - 1n)), "1bffffffffffffffff"); // max uint round-trips
  assert.deepEqual(decode(encode(cInt(-(2n ** 64n)))), { t: "int", v: -(2n ** 64n) }); // min int64 round-trips
  assert.throws(() => encode(cInt(2n ** 64n)), /out of range/);
  assert.throws(() => encode(cInt(-(2n ** 64n) - 1n)), /out of range/);
  assert.throws(() => encode(cInt(2n ** 100n)), /out of range/);
});

test("boundary: length-31 items decode correctly (regression — ai=24/value-31 vs ai=31 conflation)", () => {
  // Verified fuzz bug: parseHead once collapsed `ai=24, value=31` (legit
  // 1-byte length) with `ai=31` (indefinite marker), rejecting EVERY
  // 31-byte bytestring and misparsing definite 31-item arrays.
  const b31 = new Uint8Array(31).fill(0xab);
  const enc = encode(cBytes(b31));
  assert.ok(toHex(enc).startsWith("581f"), `expected 581f header, got ${toHex(enc).slice(0, 4)}`);
  assert.deepEqual(decode(enc), { t: "bytes", v: b31 });
  // definite 31-item array: 98 1f — must decode as definite, not indefinite
  const items31 = Array.from({ length: 31 }, (_, i) => cInt(BigInt(i)));
  const enc31 = encode({ t: "list", items: items31, indefinite: false });
  assert.ok(toHex(enc31).startsWith("981f"), `expected 981f header, got ${toHex(enc31).slice(0, 4)}`);
  assert.deepEqual(decode(enc31), { t: "list", items: items31, indefinite: false });
  // nested: 31-byte bytestring inside a constr
  const nested = cConstr(0, [cBytes(b31), cList([cInt(1n)])]);
  assert.deepEqual(decode(encode(nested)), nested);
});

test("decoder rejects every truncation of a nested structure (robustness sweep)", () => {
  const v = cConstr(0, [cList([cInt(1n), cInt(2n)]), cBytes(fromHex("a1b2")), cBool(true)]);
  const enc = encode(v);
  for (let cut = 0; cut < enc.length; cut++) {
    assert.throws(() => decode(enc.slice(0, cut)), `truncation at ${cut}/${enc.length} must throw`);
  }
});

test("deterministic fuzz: random Plutus-Data trees round-trip encode→decode", () => {
  // xorshift32 — deterministic across runs (no flaky failures), 500 trees.
  let state = 0x9e3779b9;
  const rnd = (): number => {
    state ^= (state << 13) >>> 0;
    state >>>= 0;
    state ^= state >>> 17;
    state ^= (state << 5) >>> 0;
    state >>>= 0;
    return state / 0x100000000;
  };
  const randBytes = (n: number): Uint8Array => {
    const b = new Uint8Array(n);
    for (let i = 0; i < n; i++) b[i] = Math.floor(rnd() * 256);
    return b;
  };
  const gen = (depth: number): import("../src/cbor.js").Cbor => {
    const r = rnd();
    if (depth <= 0 || r < 0.35) {
      const t = rnd();
      if (t < 0.45) {
        const mag = BigInt(Math.floor(rnd() * 2 ** 31));
        return cInt(rnd() < 0.5 ? mag : -mag);
      }
      if (t < 0.7) return cBytes(randBytes(Math.floor(rnd() * 33)));
      return cBool(rnd() < 0.5);
    }
    if (r < 0.7) {
      // list — both encodings (definite + indefinite) are in the decode subset
      const n = Math.floor(rnd() * 4);
      const items = Array.from({ length: n }, () => gen(depth - 1));
      return n === 0 || rnd() < 0.5 ? cList(items) : { t: "list", items, indefinite: false };
    }
    // constr tag — both compact ranges (alt 0–6 and alt ≥ 7)
    const alt = rnd() < 0.5 ? Math.floor(rnd() * 7) : 7 + Math.floor(rnd() * 14);
    const n = Math.floor(rnd() * 3);
    const fields = Array.from({ length: n }, () => gen(depth - 1));
    return { t: "tag", tag: alt < 7 ? 121 + alt : 1280 + (alt - 7), content: cList(fields) };
  };
  for (let i = 0; i < 500; i++) {
    const v = gen(4);
    assert.deepEqual(decode(encode(v)), v, `fuzz iteration ${i}`);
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