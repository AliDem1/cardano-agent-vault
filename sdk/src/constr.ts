/**
 * Internal Plutus-Data decode helpers shared by types.ts and minswap.ts.
 *
 * NOT part of the public SDK surface (deliberately not re-exported from
 * index.ts) — these are wire-format primitives, not domain API.
 *
 * Constr tag scheme (verified against Aiken + CSL — docs/VERIFIED_API_FACTS.md §CBOR):
 *   alt 0..6 → tag 121+alt · alt ≥ 7 → 1280+(alt-7) · Bool = Constr(0/1,[]).
 */

import { Cbor } from "./cbor.js";

export function constrOf(c: Cbor): { alt: number; fields: Cbor[] } {
  if (c.t !== "tag") throw new Error("expected a constr (tagged) CBOR value");
  let alt: number;
  if (c.tag >= 121 && c.tag <= 127) alt = c.tag - 121;
  else if (c.tag >= 1280) alt = c.tag - 1280 + 7;
  else throw new Error(`CBOR tag ${c.tag} is not a Plutus Data constr tag`);
  if (c.content.t !== "list") throw new Error("constr content must be a list");
  return { alt, fields: c.content.items };
}

export function intOf(c: Cbor, what?: string): bigint {
  if (c.t !== "int") throw new Error(what ? `expected int for ${what}` : "expected int");
  return c.v;
}

export function bytesOf(c: Cbor, what?: string): Uint8Array {
  if (c.t !== "bytes") throw new Error(what ? `expected bytes for ${what}` : "expected bytes");
  return c.v;
}

/** Plutus Data Bool = Constr: False = Constr(0,[]), True = Constr(1,[]). */
export function boolOf(c: Cbor, what?: string): boolean {
  const { alt, fields } = constrOf(c);
  if (fields.length !== 0) throw new Error(`bool for ${what ?? "value"}: Constr must have no fields`);
  if (alt === 0) return false;
  if (alt === 1) return true;
  throw new Error(`bool for ${what ?? "value"}: unexpected alternative ${alt}`);
}

export function listOf(c: Cbor, what?: string): Cbor[] {
  if (c.t !== "list") throw new Error(what ? `expected list for ${what}` : "expected list");
  return c.items;
}