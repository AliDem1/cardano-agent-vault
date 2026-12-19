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
  cOption,
  decode,
  encode,
  fromHex,
  toHex,
} from "./cbor.js";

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

// ---------------------------------------------------------------- decode helpers

function constrOf(c: Cbor): { alt: number; fields: Cbor[] } {
  if (c.t !== "tag") throw new Error("expected a constr (tagged) CBOR value");
  let alt: number;
  if (c.tag >= 121 && c.tag <= 127) alt = c.tag - 121;
  else if (c.tag >= 1280) alt = c.tag - 1280 + 7;
  else throw new Error(`CBOR tag ${c.tag} is not a Plutus Data constr tag`);
  if (c.content.t !== "list") throw new Error("constr content must be a list");
  return { alt, fields: c.content.items };
}

function intOf(c: Cbor, what: string): bigint {
  if (c.t !== "int") throw new Error(`expected int for ${what}`);
  return c.v;
}

function bytesOf(c: Cbor, what: string): Uint8Array {
  if (c.t !== "bytes") throw new Error(`expected bytes for ${what}`);
  return c.v;
}

/** Plutus Data Bool = Constr: False = Constr(0,[]), True = Constr(1,[]). */
function boolOf(c: Cbor, what: string): boolean {
  const { alt, fields } = constrOf(c);
  if (fields.length !== 0) throw new Error(`bool for ${what}: Constr must have no fields`);
  if (alt === 0) return false;
  if (alt === 1) return true;
  throw new Error(`bool for ${what}: unexpected alternative ${alt}`);
}

function listOf(c: Cbor, what: string): Cbor[] {
  if (c.t !== "list") throw new Error(`expected list for ${what}`);
  return c.items;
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
  const { alt, fields } = constrOf(decode(bytes));
  if (alt !== 0 || fields.length !== 4) throw new Error("ConfigDatum: bad shape");
  return {
    owners: listOf(fields[0], "ConfigDatum.owners").map((o) => bytesOf(o, "owner")),
    threshold: intOf(fields[1], "ConfigDatum.threshold"),
    adapters: listOf(fields[2], "ConfigDatum.adapters").map(decAdapterRef),
    paused: boolOf(fields[3], "ConfigDatum.paused"),
  };
}

export function decodeAllowanceDatum(bytes: Uint8Array): AllowanceDatum {
  const { alt, fields } = constrOf(decode(bytes));
  if (alt !== 0 || fields.length !== 9) throw new Error("AllowanceDatum: bad shape");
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
  };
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
  if (alt !== 0 || fields.length !== 9) throw new Error("AllowanceDatum: bad shape");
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