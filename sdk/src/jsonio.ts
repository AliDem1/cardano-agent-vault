/**
 * JSON <-> domain converters for the CLI/MCP/agent surfaces.
 *
 * JSON-safe representation of the SDK domain types:
 *  - bytes   → hex strings
 *  - bigint  → decimal strings
 * Everything is validated strictly; malformed input throws InputError.
 */

import { fromHex, toHex } from "./cbor.js";
import {
  AdapterGrant,
  AdapterRef,
  AllowanceDatum,
  AssetCap,
  AssetKey,
  ConfigDatum,
  VaultRedeemer,
} from "./types.js";

export class InputError extends Error {}

function needHex(v: unknown, what: string): Uint8Array {
  if (typeof v !== "string" || !/^(?:[0-9a-f]{2})*$/i.test(v)) {
    throw new InputError(`${what}: expected hex string, got ${JSON.stringify(v)}`);
  }
  return fromHex(v.toLowerCase());
}

function needBigInt(v: unknown, what: string): bigint {
  if (typeof v === "bigint") return v;
  if (typeof v === "string" && /^-?\d+$/.test(v)) return BigInt(v);
  if (typeof v === "number" && Number.isSafeInteger(v)) return BigInt(v);
  throw new InputError(`${what}: expected decimal string/integer, got ${JSON.stringify(v)}`);
}

function needArray(v: unknown, what: string): unknown[] {
  if (!Array.isArray(v)) throw new InputError(`${what}: expected array`);
  return v;
}

function needObject(v: unknown, what: string): Record<string, unknown> {
  if (typeof v !== "object" || v === null || Array.isArray(v)) {
    throw new InputError(`${what}: expected object`);
  }
  return v as Record<string, unknown>;
}

// ---------------------------------------------------------------- keys/caps

export function assetKeyFromJson(j: unknown): AssetKey {
  const o = needObject(j, "AssetKey");
  return { policyId: needHex(o.policyId, "AssetKey.policyId"), assetName: needHex(o.assetName, "AssetKey.assetName") };
}

export function assetKeyToJson(k: AssetKey): { policyId: string; assetName: string } {
  return { policyId: toHex(k.policyId), assetName: toHex(k.assetName) };
}

export function assetCapFromJson(j: unknown): AssetCap {
  const o = needObject(j, "AssetCap");
  return { key: assetKeyFromJson(o.key), cap: needBigInt(o.cap, "AssetCap.cap") };
}

export function assetCapToJson(c: AssetCap): { key: unknown; cap: string } {
  return { key: assetKeyToJson(c.key), cap: c.cap.toString() };
}

// ---------------------------------------------------------------- grants/config

export function adapterRefFromJson(j: unknown): AdapterRef {
  const o = needObject(j, "AdapterRef");
  return {
    adapterScript: needHex(o.adapterScript, "AdapterRef.adapterScript"),
    orderScript: needHex(o.orderScript, "AdapterRef.orderScript"),
  };
}

export function adapterGrantFromJson(j: unknown): AdapterGrant {
  const o = needObject(j, "AdapterGrant");
  return {
    adapterScript: needHex(o.adapterScript, "AdapterGrant.adapterScript"),
    pools: needArray(o.pools, "AdapterGrant.pools").map(assetKeyFromJson),
    steps: needArray(o.steps, "AdapterGrant.steps").map((s, i) => {
      const n = needBigInt(s, `AdapterGrant.steps[${i}]`);
      if (n < 0n || n > 10n) throw new InputError(`AdapterGrant.steps[${i}]: must be 0..10 (OrderStep discriminant)`);
      return Number(n);
    }),
    maxBatcherFee: needBigInt(o.maxBatcherFee, "AdapterGrant.maxBatcherFee"),
    maxOrderTtl: needBigInt(o.maxOrderTtl, "AdapterGrant.maxOrderTtl"),
    maxCancelTip: needBigInt(o.maxCancelTip, "AdapterGrant.maxCancelTip"),
  };
}

export function configFromJson(j: unknown): ConfigDatum {
  const o = needObject(j, "ConfigDatum");
  const threshold = needBigInt(o.threshold, "ConfigDatum.threshold");
  const owners = needArray(o.owners, "ConfigDatum.owners").map((x, i) => needHex(x, `ConfigDatum.owners[${i}]`));
  if (owners.length === 0) throw new InputError("ConfigDatum.owners: must be non-empty");
  if (threshold < 1n || threshold > BigInt(owners.length)) {
    throw new InputError(`ConfigDatum.threshold: ${threshold} outside 1..${owners.length}`);
  }
  return {
    owners,
    threshold,
    adapters: needArray(o.adapters, "ConfigDatum.adapters").map(adapterRefFromJson),
    paused: o.paused === true,
  };
}

export function configToJson(c: ConfigDatum): Record<string, unknown> {
  return {
    owners: c.owners.map(toHex),
    threshold: c.threshold.toString(),
    adapters: c.adapters.map((a) => ({ adapterScript: toHex(a.adapterScript), orderScript: toHex(a.orderScript) })),
    paused: c.paused,
  };
}

// ---------------------------------------------------------------- allowance

export function allowanceFromJson(j: unknown): AllowanceDatum {
  const o = needObject(j, "AllowanceDatum");
  const start = needBigInt(o.windowStart, "AllowanceDatum.windowStart");
  const end = needBigInt(o.windowEnd, "AllowanceDatum.windowEnd");
  if (start >= end) throw new InputError("AllowanceDatum: windowStart must be < windowEnd");
  return {
    agent: needHex(o.agent, "AllowanceDatum.agent"),
    vaultScript: needHex(o.vaultScript, "AllowanceDatum.vaultScript"),
    txCaps: needArray(o.txCaps, "AllowanceDatum.txCaps").map(assetCapFromJson),
    windowCap: needArray(o.windowCap, "AllowanceDatum.windowCap").map(assetCapFromJson),
    windowStart: start,
    windowEnd: end,
    windowSpent: needArray(o.windowSpent, "AllowanceDatum.windowSpent").map(assetCapFromJson),
    maxFee: needBigInt(o.maxFee, "AllowanceDatum.maxFee"),
    grants: needArray(o.grants, "AllowanceDatum.grants").map(adapterGrantFromJson),
    configRef: configRefFromJson(o.configRef),
  };
}

/** E30 pin: `[txIdHex, outputIndex]` — txId MUST be 32 bytes (a real tx id). */
export function configRefFromJson(j: unknown): [Uint8Array, bigint] {
  const arr = needArray(j, "AllowanceDatum.configRef");
  if (arr.length !== 2) throw new InputError("AllowanceDatum.configRef: expected [txIdHex, outputIndex]");
  const txId = needHex(arr[0], "AllowanceDatum.configRef.txId");
  if (txId.length !== 32) throw new InputError("AllowanceDatum.configRef.txId: must be 32 bytes (64 hex chars)");
  const idx = needBigInt(arr[1], "AllowanceDatum.configRef.outputIndex");
  if (idx < 0n) throw new InputError("AllowanceDatum.configRef.outputIndex: must be >= 0");
  return [txId, idx];
}

export function allowanceToJson(a: AllowanceDatum): Record<string, unknown> {
  return {
    agent: toHex(a.agent),
    vaultScript: toHex(a.vaultScript),
    txCaps: a.txCaps.map(assetCapToJson),
    windowCap: a.windowCap.map(assetCapToJson),
    windowStart: a.windowStart.toString(),
    windowEnd: a.windowEnd.toString(),
    windowSpent: a.windowSpent.map(assetCapToJson),
    maxFee: a.maxFee.toString(),
    grants: a.grants.map((g) => ({
      adapterScript: toHex(g.adapterScript),
      pools: g.pools.map(assetKeyToJson),
      steps: g.steps,
      maxBatcherFee: g.maxBatcherFee.toString(),
      maxOrderTtl: g.maxOrderTtl.toString(),
      maxCancelTip: g.maxCancelTip.toString(),
    })),
    configRef: [toHex(a.configRef[0]), a.configRef[1].toString()],
  };
}

// ---------------------------------------------------------------- redeemer

export function redeemerFromJson(j: unknown): VaultRedeemer {
  const o = needObject(j, "VaultRedeemer");
  const kind = o.kind;
  if (kind === "AgentSpend") return { kind: "AgentSpend" };
  if (kind === "CoSignedSpend") return { kind: "CoSignedSpend" };
  if (kind === "OwnerManage") {
    const action = needObject(o.action, "OwnerAction");
    const ak = action.kind;
    if (ak === "Sweep") return { kind: "OwnerManage", action: { kind: "Sweep" } };
    if (ak === "Revoke") return { kind: "OwnerManage", action: { kind: "Revoke" } };
    if (ak === "SetPaused") {
      return { kind: "OwnerManage", action: { kind: "SetPaused", paused: action.paused === true } };
    }
    if (ak === "UpdateConfig") {
      return { kind: "OwnerManage", action: { kind: "UpdateConfig", config: configFromJson(action.config) } };
    }
    throw new InputError(`OwnerAction.kind: unknown ${JSON.stringify(ak)}`);
  }
  throw new InputError(`VaultRedeemer.kind: expected AgentSpend|CoSignedSpend|OwnerManage, got ${JSON.stringify(kind)}`);
}

// ---------------------------------------------------------------- outflows

/** Outflows JSON: { "<policyHex>.<nameHex>": "<decimal>" } — ADA key is ".".
 *
 * Keys are normalized to the canonical `assetKeyHex` form (lowercase) so case
 * variants of the same asset match cap entries (the on-chain rules compare
 * bytes, which are case-free — the mirror must not diverge). Case-variant
 * collisions SUM (never silently drop a quantity); exact duplicates cannot
 * reach here (JSON parsing collapses them). */
export function outflowsFromJson(j: unknown): Map<string, bigint> {
  const o = needObject(j, "outflows");
  const m = new Map<string, bigint>();
  for (const [k, v] of Object.entries(o)) {
    const key = k.toLowerCase();
    const val = needBigInt(v, `outflows[${k}]`);
    m.set(key, (m.get(key) ?? 0n) + val);
  }
  return m;
}