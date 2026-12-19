/**
 * Minimal CBOR codec for the Plutus Data subset used by cardano-agent-vault.
 *
 * CONVENTION: AIKEN (empirically verified against CSL — the ledger reference
 * library — on 2026-12-19; full evidence in docs/VERIFIED_API_FACTS.md §CBOR):
 *
 *  - Constr(alt, fields): CBOR tag carrying the alternative —
 *      alt 0..6  → tag 121+alt      (d8 79 … d8 7f)
 *      alt ≥ 7   → tag 1280+(alt-7) (d9 05 00 …)
 *    fields empty   → definite empty array (0x80)
 *    fields non-empty → indefinite array (0x9f … 0xff)
 *  - Lists: empty → 0x80; non-empty → indefinite (0x9f … 0xff)
 *  - Tuples serialize as lists.
 *  - ⚠ Option uses the AIKEN convention — INVERTED vs the Haskell standard:
 *      Some(x) = Constr(0, [x])   →  d879 9f … ff
 *      None    = Constr(1, [])    →  d87a 80
 *    (Ledger-standard None=d87980 / Some=d87a9f… are REJECTED by Aiken's
 *    typed deserializer — verified by probe. Never emit them here.)
 *  - Records are single-constructor enums: Constr(0, [fields…]).
 *
 * Golden vectors (Aiken `serialise`, pinned by contracts/lib/encoding.test.ak):
 *   42        → 182a
 *   Some(42)  → d8799f182aff
 *   None      → d87a80
 *   (1,2)     → 9f0102ff
 *   #"a1b2"   → 42a1b2
 *   []        → 80
 */

/** A decoded/re-encodable CBOR value (Plutus Data subset).
 *
 * NOTE: there is deliberately NO bool variant — Plutus Data encodes Bool as
 * Constr (verified against Aiken serialise + CSL on 2026-12-19):
 *   True  = d87a80 = Constr(1, [])
 *   False = d87980 = Constr(0, [])
 * CBOR simple values f4/f5 (major type 7) NEVER appear in Plutus Data and
 * Aiken's cbor.deserialise rejects them outright. Use cBool()/boolOf(). */
export type Cbor =
  | { t: "int"; v: bigint }
  | { t: "bytes"; v: Uint8Array }
  | { t: "list"; items: Cbor[]; indefinite: boolean }
  | { t: "tag"; tag: number; content: Cbor };

// ---------------------------------------------------------------- helpers

export function toHex(b: Uint8Array): string {
  let s = "";
  for (const x of b) s += x.toString(16).padStart(2, "0");
  return s;
}

const HEX_PAIRS_RE = /^(?:[0-9a-fA-F]{2})*$/;

/** Strict: rejects odd length AND invalid characters (silent zero-filling
 *  of malformed hex at an input boundary would corrupt keys/hashes). */
export function fromHex(h: string): Uint8Array {
  if (h.length % 2 !== 0) throw new Error("hex string must have even length");
  if (!HEX_PAIRS_RE.test(h)) throw new Error("hex string contains invalid characters");
  const out = new Uint8Array(h.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(h.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

/** Fixed-width big-endian byte representation of a non-negative BigInt. */
export function bigIntToBytes(v: bigint, len?: number): Uint8Array {
  if (v < 0n) throw new Error("bigIntToBytes: negative value");
  const hex = v.toString(16);
  const padded = hex.length % 2 === 0 ? hex : "0" + hex;
  const raw = fromHex(padded === "0" ? "" : padded);
  if (v === 0n) return new Uint8Array(len ?? 0);
  if (len === undefined) return raw;
  if (raw.length > len) throw new Error("bigIntToBytes: value too large for width");
  const out = new Uint8Array(len);
  out.set(raw, len - raw.length);
  return out;
}

export function bytesToBigInt(b: Uint8Array): bigint {
  let v = 0n;
  for (const x of b) v = (v << 8n) | BigInt(x);
  return v;
}

// ---------------------------------------------------------------- builders

export const cInt = (v: bigint): Cbor => ({ t: "int", v });
export const cBytes = (v: Uint8Array): Cbor => ({ t: "bytes", v });

/** Plutus Data Bool: True = Constr(1,[]), False = Constr(0,[]) — NOT f5/f4. */
export function cBool(v: boolean): Cbor {
  return cConstr(v ? 1 : 0, []);
}

export function cList(items: Cbor[]): Cbor {
  // Aiken behavior (golden-pinned): empty → definite 0x80; non-empty →
  // indefinite 0x9f…0xff.
  return { t: "list", items, indefinite: items.length > 0 };
}

/** Constr per the Aiken/CSL compact-tag scheme. */
export function cConstr(alt: number, fields: Cbor[]): Cbor {
  if (!Number.isInteger(alt) || alt < 0) throw new Error(`cConstr: bad alternative ${alt}`);
  const tag = alt < 7 ? 121 + alt : 1280 + (alt - 7);
  // Empty field lists serialize as a DEFINITE empty array (matches Aiken's
  // None = d87a80 and empty-constr behavior) — cList handles that.
  return { t: "tag", tag, content: cList(fields) };
}

/** Aiken Option convention: Some = Constr(0,[x]), None = Constr(1,[]). */
export function cOption(v: Cbor | null): Cbor {
  return v === null ? cConstr(1, []) : cConstr(0, [v]);
}

// ---------------------------------------------------------------- serializer

function writeHead(out: number[], major: number, arg: bigint): void {
  // CBOR's widest integer field is 8 bytes (max 2^64−1). The Plutus Data
  // subset has no bignum form — anything wider is UNENCODABLE and must
  // throw; silently truncating would corrupt caps/amounts (verified bug).
  if (arg >= 0x10000000000000000n) {
    throw new Error(`CBOR value out of range: ${arg} (≥ 2^64 is not encodable in the Plutus Data subset)`);
  }
  const mt = major << 5;
  if (arg < 24n) {
    out.push(mt | Number(arg));
  } else if (arg < 0x100n) {
    out.push(mt | 24, Number(arg));
  } else if (arg < 0x10000n) {
    out.push(mt | 25, Number((arg >> 8n) & 0xffn), Number(arg & 0xffn));
  } else if (arg < 0x100000000n) {
    out.push(
      mt | 26,
      Number((arg >> 24n) & 0xffn),
      Number((arg >> 16n) & 0xffn),
      Number((arg >> 8n) & 0xffn),
      Number(arg & 0xffn),
    );
  } else {
    out.push(
      mt | 27,
      Number((arg >> 56n) & 0xffn),
      Number((arg >> 48n) & 0xffn),
      Number((arg >> 40n) & 0xffn),
      Number((arg >> 32n) & 0xffn),
      Number((arg >> 24n) & 0xffn),
      Number((arg >> 16n) & 0xffn),
      Number((arg >> 8n) & 0xffn),
      Number(arg & 0xffn),
    );
  }
}

export function encode(c: Cbor): Uint8Array {
  const out: number[] = [];
  writeCbor(out, c);
  return Uint8Array.from(out);
}

function writeCbor(out: number[], c: Cbor): void {
  switch (c.t) {
    case "int": {
      if (c.v >= 0n) writeHead(out, 0, c.v);
      else writeHead(out, 1, -1n - c.v);
      return;
    }
    case "bytes":
      writeHead(out, 2, BigInt(c.v.length));
      out.push(...c.v);
      return;
    case "list": {
      if (c.indefinite) {
        out.push(0x9f);
        for (const item of c.items) writeCbor(out, item);
        out.push(0xff);
      } else {
        writeHead(out, 4, BigInt(c.items.length));
        for (const item of c.items) writeCbor(out, item);
      }
      return;
    }
    case "tag": {
      writeHead(out, 6, BigInt(c.tag));
      writeCbor(out, c.content);
      return;
    }
  }
}

// ---------------------------------------------------------------- parser

export function decode(bytes: Uint8Array): Cbor {
  const r = parseCbor(bytes, 0);
  if (r.pos !== bytes.length) throw new Error("decode: trailing bytes after value");
  return r.value;
}

interface ParseResult {
  value: Cbor;
  pos: number;
}

function parseHead(
  bytes: Uint8Array,
  pos: number,
): { major: number; arg: bigint; ai: number; pos: number } {
  if (pos >= bytes.length) throw new Error("decode: unexpected end of input");
  const ib = bytes[pos];
  const major = ib >> 5;
  const ai = ib & 0x1f;
  let p = pos + 1;
  const need = (n: number): void => {
    if (p + n > bytes.length) throw new Error("decode: truncated input (header runs past end)");
  };
  let arg: bigint;
  if (ai < 24) {
    arg = BigInt(ai);
  } else if (ai === 24) {
    need(1);
    arg = BigInt(bytes[p]);
    p += 1;
  } else if (ai === 25) {
    need(2);
    arg = BigInt((bytes[p] << 8) | bytes[p + 1]);
    p += 2;
  } else if (ai === 26) {
    need(4);
    arg = 0n;
    for (let i = 0; i < 4; i++) arg = (arg << 8n) | BigInt(bytes[p + i]);
    p += 4;
  } else if (ai === 27) {
    need(8);
    arg = 0n;
    for (let i = 0; i < 8; i++) arg = (arg << 8n) | BigInt(bytes[p + i]);
    p += 8;
  } else if (ai === 31) {
    // Indefinite-length marker. Callers MUST branch on `ai`, NOT on `arg`:
    // collapsing this to arg=31n once conflated it with a legitimate
    // 1-byte length of 31 (ai=24, value=31) — a verified fuzz bug that
    // rejected every 31-byte bytestring.
    arg = 0n;
  } else {
    throw new Error(`decode: reserved additional info ${ai}`);
  }
  return { major, arg, ai, pos: p };
}

function parseCbor(bytes: Uint8Array, pos: number): ParseResult {
  const { major, arg, ai, pos: p0 } = parseHead(bytes, pos);
  switch (major) {
    case 0:
      if (ai === 31) throw new Error("decode: break code is not a valid integer here");
      return { value: { t: "int", v: arg }, pos: p0 };
    case 1:
      if (ai === 31) throw new Error("decode: break code is not a valid integer here");
      return { value: { t: "int", v: -1n - arg }, pos: p0 };
    case 2: {
      if (ai === 31) throw new Error("decode: indefinite-length bytes not supported");
      const v = bytes.slice(p0, p0 + Number(arg));
      if (v.length !== Number(arg)) throw new Error("decode: truncated bytes");
      return { value: { t: "bytes", v }, pos: p0 + Number(arg) };
    }
    case 7: {
      // Plutus Data never uses CBOR simple values (bools are Constr-encoded);
      // Aiken's cbor.deserialise rejects major type 7 outright — same here.
      throw new Error(
        `decode: major type 7 (simple/float) is not Plutus Data — bools are Constr(0/1,[])`,
      );
    }
    case 4: {
      if (ai === 31) {
        // indefinite array
        const items: Cbor[] = [];
        let p = p0;
        while (p < bytes.length && bytes[p] !== 0xff) {
          const r = parseCbor(bytes, p);
          items.push(r.value);
          p = r.pos;
        }
        if (p >= bytes.length) throw new Error("decode: unterminated indefinite array");
        return { value: { t: "list", items, indefinite: true }, pos: p + 1 };
      }
      const items: Cbor[] = [];
      let p = p0;
      for (let i = 0; i < Number(arg); i++) {
        const r = parseCbor(bytes, p);
        items.push(r.value);
        p = r.pos;
      }
      return { value: { t: "list", items, indefinite: false }, pos: p };
    }
    case 6: {
      if (ai === 31) throw new Error("decode: tags do not use indefinite-length markers");
      const content = parseCbor(bytes, p0);
      return { value: { t: "tag", tag: Number(arg), content: content.value }, pos: content.pos };
    }
    default:
      throw new Error(`decode: unsupported major type ${major}`);
  }
}

/** Convenience: hex in → hex out. */
export function encodeHex(c: Cbor): string {
  return toHex(encode(c));
}