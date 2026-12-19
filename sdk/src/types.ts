/**
 * Domain types for cardano-agent-vault — exact mirrors of
 * `contracts/lib/types.ak`. FIELD ORDER IS THE WIRE FORMAT (CBOR constr
 * fields are positional) — any change here must change the Aiken type in
 * lockstep and regenerate the golden vectors (docs/AUDIT_SCOPE.md).
 *
 * Encoding convention: Aiken (see docs/VERIFIED_API_FACTS.md §CBOR):
 *  - records/enums → Constr(alt, fields…), alt = declaration order
 *  - Option (AIKEN convention, inverted vs Haskell): Some=Constr(0,[x]), None=Constr(1,[])
 *  - ADA asset convention: policyId = assetName = empty bytes (stdlib's
 *    ada_policy_id/ada_asset_name are empty values)
 */

import {
  Cbor,
  cBool,
  cBytes,
  cConstr,
  cInt,
  cList,
  decode,
  encode,
  fromHex,
  toHex,
} from "./cbor.js";
import { boolOf, bytesOf, constrOf, intOf, listOf } from "./constr.js";

// ---------------------------------------------------------------- domain types

export interface AssetKey {
  policyId: Uint8Array;
  assetName: Uint8Array;
}

export interface AssetCap {
  key: AssetKey;
  cap: bigint;
}

export interface AdapterRef {
  adapterScript: Uint8Array;
  orderScript: Uint8Array;
}

export interface AdapterGrant {
  adapterScript: Uint8Array;
  pools: AssetKey[];
  /** Allowed OrderStep discriminants (Slice-1: [0] = SwapExactIn). */
  steps: number[];
  maxBatcherFee: bigint;
  maxOrderTtl: bigint;
  maxCancelTip: bigint;
}

export interface ConfigDatum {
  owners: Uint8Array[];
  threshold: bigint;
  adapters: AdapterRef[];
  paused: boolean;
}

export interface AllowanceDatum {
  agent: Uint8Array;
  vaultScript: Uint8Array;
  txCaps: AssetCap[];
  windowCap: AssetCap[];
  windowStart: bigint;
  windowEnd: bigint;
  windowSpent: AssetCap[];
  maxFee: bigint;
  grants: AdapterGrant[];
  /**
   * E30 pin: `[txId, outputIndex]` of the legit Config UTxO this allowance
   * was issued under. On-chain, every path authenticates the tx's referenced
   * config against this pin (a planted look-alike config grants nothing).
   * Wire format: CBOR tuple `[bytes, int]` — appended last (field order =
   * wire format; mirrors contracts/lib/types.ak).
   */
  configRef: [Uint8Array, bigint];
}

export type VaultDatum =
  | { kind: "Config"; config: ConfigDatum }
  | { kind: "Allowance"; allowance: AllowanceDatum };

export type OwnerAction =
  | { kind: "Sweep" }
  | { kind: "UpdateConfig"; config: ConfigDatum }
  | { kind: "SetPaused"; paused: boolean }
  | { kind: "Revoke" };

export type VaultRedeemer =
  | { kind: "AgentSpend" }
  | { kind: "CoSignedSpend" }
  | { kind: "OwnerManage"; action: OwnerAction };

/** ADA asset convention (empty policy + empty name). */
export const ADA_KEY: AssetKey = { policyId: new Uint8Array(0), assetName: new Uint8Array(0) };

/** Canonical asset key for maps/sets: hex of policyId ++ "." ++ assetName. */
export function assetKeyHex(k: AssetKey): string {
  return `${toHex(k.policyId)}.${toHex(k.assetName)}`;
}

export function isAdaKey(k: AssetKey): boolean {
  return k.policyId.length === 0 && k.assetName.length === 0;
}

// ---------------------------------------------------------------- encoders

const encAssetKey = (k: AssetKey): Cbor =>
  cConstr(0, [cBytes(k.policyId), cBytes(k.assetName)]);

const encAssetCap = (c: AssetCap): Cbor => cConstr(0, [encAssetKey(c.key), cInt(c.cap)]);

const encAdapterRef = (r: AdapterRef): Cbor =>
  cConstr(0, [cBytes(r.adapterScript), cBytes(r.orderScript)]);

const encAdapterGrant = (g: AdapterGrant): Cbor =>
  cConstr(0, [
    cBytes(g.adapterScript),
    cList(g.pools.map(encAssetKey)),
    cList(g.steps.map((s) => cInt(BigInt(s)))),
    cInt(g.maxBatcherFee),
    cInt(g.maxOrderTtl),
    cInt(g.maxCancelTip),
  ]);

export function encodeConfigDatumCbor(c: ConfigDatum): Cbor {
  return cConstr(0, [
    cList(c.owners.map((o) => cBytes(o))),
    cInt(c.threshold),
    cList(c.adapters.map(encAdapterRef)),
    cBool(c.paused),
  ]);
}

export function encodeAllowanceDatumCbor(a: AllowanceDatum): Cbor {
  return cConstr(0, [
    cBytes(a.agent),
    cBytes(a.vaultScript),
    cList(a.txCaps.map(encAssetCap)),
    cList(a.windowCap.map(encAssetCap)),
    cInt(a.windowStart),
    cInt(a.windowEnd),
    cList(a.windowSpent.map(encAssetCap)),
    cInt(a.maxFee),
    cList(a.grants.map(encAdapterGrant)),
    // E30 pin — tuple = CBOR list (appended last; field order = wire format).
    cList([cBytes(a.configRef[0]), cInt(a.configRef[1])]),
  ]);
}

export function encodeVaultDatumCbor(v: VaultDatum): Cbor {
  return v.kind === "Config"
    ? cConstr(0, [encodeConfigDatumCbor(v.config)])
    : cConstr(1, [encodeAllowanceDatumCbor(v.allowance)]);
}

function encOwnerAction(a: OwnerAction): Cbor {
  switch (a.kind) {
    case "Sweep":
      return cConstr(0, []);
    case "UpdateConfig":
      return cConstr(1, [encodeConfigDatumCbor(a.config)]);
    case "SetPaused":
      return cConstr(2, [cBool(a.paused)]);
    case "Revoke":
      return cConstr(3, []);
  }
}

export function encodeVaultRedeemerCbor(r: VaultRedeemer): Cbor {
  switch (r.kind) {
    case "AgentSpend":
      return cConstr(0, []);
    case "CoSignedSpend":
      return cConstr(1, []);
    case "OwnerManage":
      return cConstr(2, [encOwnerAction(r.action)]);
  }
}

// hex convenience
export const encodeConfigDatumHex = (c: ConfigDatum): string => toHex(encode(encodeConfigDatumCbor(c)));
export const encodeAllowanceDatumHex = (a: AllowanceDatum): string => toHex(encode(encodeAllowanceDatumCbor(a)));
export const encodeVaultDatumHex = (v: VaultDatum): string => toHex(encode(encodeVaultDatumCbor(v)));
export const encodeVaultRedeemerHex = (r: VaultRedeemer): string => toHex(encode(encodeVaultRedeemerCbor(r)));

// ---------------------------------------------------------------- decoders

function decAssetKey(c: Cbor): AssetKey {
  const { alt, fields } = constrOf(c);
  if (alt !== 0 || fields.length !== 2) throw new Error("AssetKey: bad shape");
  return { policyId: bytesOf(fields[0], "AssetKey.policyId"), assetName: bytesOf(fields[1], "AssetKey.assetName") };
}

function decAssetCap(c: Cbor): AssetCap {
  const { alt, fields } = constrOf(c);
  if (alt !== 0 || fields.length !== 2) throw new Error("AssetCap: bad shape");
  return { key: decAssetKey(fields[0]), cap: intOf(fields[1], "AssetCap.cap") };
}

function decAdapterRef(c: Cbor): AdapterRef {
  const { alt, fields } = constrOf(c);
  if (alt !== 0 || fields.length !== 2) throw new Error("AdapterRef: bad shape");
  return {
    adapterScript: bytesOf(fields[0], "AdapterRef.adapterScript"),
    orderScript: bytesOf(fields[1], "AdapterRef.orderScript"),
  };
}

function decAdapterGrant(c: Cbor): AdapterGrant {
  const { alt, fields } = constrOf(c);
  if (alt !== 0 || fields.length !== 6) throw new Error("AdapterGrant: bad shape");
  return {
    adapterScript: bytesOf(fields[0], "AdapterGrant.adapterScript"),
    pools: listOf(fields[1], "AdapterGrant.pools").map(decAssetKey),
    steps: listOf(fields[2], "AdapterGrant.steps").map((s) => Number(intOf(s, "AdapterGrant.step"))),
    maxBatcherFee: intOf(fields[3], "AdapterGrant.maxBatcherFee"),
    maxOrderTtl: intOf(fields[4], "AdapterGrant.maxOrderTtl"),
    maxCancelTip: intOf(fields[5], "AdapterGrant.maxCancelTip"),
  };
}

export function decodeConfigDatum(bytes: Uint8Array): ConfigDatum {
  return decodeConfigDatumBytes(decode(bytes));
}

export function decodeAllowanceDatum(bytes: Uint8Array): AllowanceDatum {
  return decodeAllowanceDatumBytes(decode(bytes));
}

export function decodeVaultDatum(bytes: Uint8Array): VaultDatum {
  const { alt, fields } = constrOf(decode(bytes));
  if (fields.length !== 1) throw new Error("VaultDatum: bad shape");
  if (alt === 0) return { kind: "Config", config: decodeConfigDatumBytes(fields[0]) };
  if (alt === 1) return { kind: "Allowance", allowance: decodeAllowanceDatumBytes(fields[0]) };
  throw new Error(`VaultDatum: unknown alternative ${alt}`);
}

function decodeConfigDatumBytes(c: Cbor): ConfigDatum {
  // reuse the Cbor-level path (encode/decode round-trip would be wasteful)
  const { alt, fields } = constrOf(c);
  if (alt !== 0 || fields.length !== 4) throw new Error("ConfigDatum: bad shape");
  return {
    owners: listOf(fields[0], "ConfigDatum.owners").map((o) => bytesOf(o, "owner")),
    threshold: intOf(fields[1], "ConfigDatum.threshold"),
    adapters: listOf(fields[2], "ConfigDatum.adapters").map(decAdapterRef),
    paused: boolOf(fields[3], "ConfigDatum.paused"),
  };
}

function decodeAllowanceDatumBytes(c: Cbor): AllowanceDatum {
  const { alt, fields } = constrOf(c);
  if (alt !== 0 || fields.length !== 10) throw new Error("AllowanceDatum: bad shape");
  const configRef = listOf(fields[9], "AllowanceDatum.configRef");
  if (configRef.length !== 2) throw new Error("AllowanceDatum.configRef: bad shape");
  return {
    agent: bytesOf(fields[0], "AllowanceDatum.agent"),
    vaultScript: bytesOf(fields[1], "AllowanceDatum.vaultScript"),
    txCaps: listOf(fields[2], "txCaps").map(decAssetCap),
    windowCap: listOf(fields[3], "windowCap").map(decAssetCap),
    windowStart: intOf(fields[4], "windowStart"),
    windowEnd: intOf(fields[5], "windowEnd"),
    windowSpent: listOf(fields[6], "windowSpent").map(decAssetCap),
    maxFee: intOf(fields[7], "maxFee"),
    grants: listOf(fields[8], "grants").map(decAdapterGrant),
    configRef: [bytesOf(configRef[0], "configRef.txId"), intOf(configRef[1], "configRef.outputIndex")],
  };
}

export function decodeVaultDatumFromHex(hex: string): VaultDatum {
  return decodeVaultDatum(fromHex(hex));
}

export function decodeVaultRedeemer(bytes: Uint8Array): VaultRedeemer {
  const { alt, fields } = constrOf(decode(bytes));
  if (alt === 0 && fields.length === 0) return { kind: "AgentSpend" };
  if (alt === 1 && fields.length === 0) return { kind: "CoSignedSpend" };
  if (alt === 2 && fields.length === 1) {
    const a = constrOf(fields[0]);
    if (a.alt === 0 && a.fields.length === 0) return { kind: "OwnerManage", action: { kind: "Sweep" } };
    if (a.alt === 1 && a.fields.length === 1)
      return { kind: "OwnerManage", action: { kind: "UpdateConfig", config: decodeConfigDatumBytes(a.fields[0]) } };
    if (a.alt === 2 && a.fields.length === 1)
      return { kind: "OwnerManage", action: { kind: "SetPaused", paused: boolOf(a.fields[0], "paused") } };
    if (a.alt === 3 && a.fields.length === 0) return { kind: "OwnerManage", action: { kind: "Revoke" } };
    throw new Error(`OwnerAction: unknown alternative ${a.alt}`);
  }
  throw new Error(`VaultRedeemer: bad shape (alt=${alt}, fields=${fields.length})`);
}