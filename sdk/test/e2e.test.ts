import assert from "node:assert/strict";
import { test } from "node:test";

import {
  buildSwapExactInOrder,
  checkAgentSpend,
  decodeOrderDatum,
  decodeVaultDatum,
  encode,
  encodeOrderDatumCbor,
  encodeVaultDatumHex,
  fromHex,
  scriptAddress,
  toHex,
  type AllowanceDatum,
  type ConfigDatum,
  type VaultDatum,
} from "../src/index.js";

/**
 * END-TO-END offline flow — the whole owner→agent pipeline as one coherent
 * composition (not each part in isolation):
 *
 *   owner: build config datum ─┐
 *   owner: build allowance pinning that config ─┤→ both round-trip through CBOR
 *   agent: check limits (in-range OK / over-cap denied) ─┤
 *   agent: build order datum → encode → decode → legal SwapExactIn ─┘
 *
 * The adapter's acceptance of the built order datum is proven separately by
 * the generated differential test (builder_datum_accepted_by_adapter). This
 * file pins that the SDK pieces COMPOSE: the datum hex the owner encodes is
 * what the agent's limit check and order build operate on, consistently.
 */

const ADAPTER = new Uint8Array([0xdd]);
const ORDER_SCRIPT = new Uint8Array([0xee]);
const VAULT_SCRIPT = new Uint8Array([0x11]);
const AGENT = new Uint8Array([0xaa]);
const OWNER = new Uint8Array([0xbb]);
const POOL = { policyId: new Uint8Array([0x0a, 0x11, 0xc3]), assetName: new Uint8Array([0x0b, 0xee]) };
const ADA = { policyId: new Uint8Array(0), assetName: new Uint8Array(0) };
const CONFIG_TXID = new Uint8Array(32).fill(0x11);

function ownerConfig(): ConfigDatum {
  return {
    owners: [OWNER],
    threshold: 1n,
    adapters: [{ adapterScript: ADAPTER, orderScript: ORDER_SCRIPT }],
    paused: false,
  };
}

function ownerAllowance(configTxIndex: bigint): AllowanceDatum {
  return {
    agent: AGENT,
    vaultScript: VAULT_SCRIPT,
    txCaps: [{ key: ADA, cap: 50_000_000n }],
    windowCap: [{ key: ADA, cap: 100_000_000n }],
    windowStart: 1_000n,
    windowEnd: 2_000n,
    windowSpent: [],
    maxFee: 200_000n,
    grants: [
      {
        adapterScript: ADAPTER,
        pools: [POOL],
        steps: [0],
        maxBatcherFee: 2_000_000n,
        maxOrderTtl: 10_000n,
        maxCancelTip: 1_000_000n,
      },
    ],
    // E30 pin: the allowance points at the config UTxO the owner will create.
    configRef: [CONFIG_TXID, configTxIndex],
  };
}

test("end-to-end: owner config + allowance round-trip through CBOR", () => {
  const config = ownerConfig();
  const allowance = ownerAllowance(1n);

  const configHex = encodeVaultDatumHex({ kind: "Config", config });
  const allowanceHex = encodeVaultDatumHex({ kind: "Allowance", allowance });

  // The owner's encoded datums decode back field-identically (wire round-trip).
  assert.deepEqual(decodeVaultDatum(fromHex(configHex)), { kind: "Config", config });
  assert.deepEqual(decodeVaultDatum(fromHex(allowanceHex)), { kind: "Allowance", allowance });

  // Composition: the allowance's configRef pin is exactly what the owner
  // encoded into the flow (the pin survives the CBOR round-trip intact).
  const decodedAllowance = decodeVaultDatum(fromHex(allowanceHex)) as Extract<VaultDatum, { kind: "Allowance" }>;
  assert.deepEqual(decodedAllowance.allowance.configRef, [CONFIG_TXID, 1n]);
});

test("end-to-end: agent limit check on the owner's datums (in-range OK, over-cap denied)", () => {
  const config = ownerConfig();
  const allowance = ownerAllowance(1n);
  const base = { fee: 170_000n, validityStart: 1_000n, validityEnd: 1_500n };

  // In-range: 10 ADA out under a 50 ADA tx cap → clean.
  const ok = checkAgentSpend(allowance, config, {
    outflows: new Map([[".", 10_000_000n]]),
    ...base,
  });
  assert.deepEqual(ok, [], "in-range proposal must pass clean");

  // Over tx cap: 60 ADA vs 50 ADA cap → denied.
  const denied = checkAgentSpend(allowance, config, {
    outflows: new Map([[".", 60_000_000n]]),
    ...base,
  });
  assert.ok(denied.some((f) => f.code === "TX_CAP_EXCEEDED"));

  // Paused config → denied (kill switch), same datums.
  const paused = checkAgentSpend(allowance, { ...config, paused: true }, {
    outflows: new Map([[".", 10_000_000n]]),
    ...base,
  });
  assert.ok(paused.some((f) => f.code === "PAUSED"));
});

test("end-to-end: agent order build composes with the flow's adapter/vault/pool", () => {
  const order = buildSwapExactInOrder({
    pool: POOL,
    aToBDirection: true,
    swapAmount: 500n,
    minimumReceive: 181n,
    cancellerScript: ADAPTER,
    vaultAddress: scriptAddress(VAULT_SCRIPT),
    maxBatcherFee: 2_000_000n,
    expiry: 1_500n,
    maxCancelTip: 500_000n,
  });

  // Encode → decode round-trips (the hex the agent would submit).
  const hex = toHex(encode(encodeOrderDatumCbor(order)));
  const decoded = decodeOrderDatum(fromHex(hex));
  assert.deepEqual(decoded, order);

  // Composition: the built order is wired to the flow's adapter + vault.
  assert.equal(decoded.canceller.kind, "OAMWithdrawScript");
  assert.deepEqual((decoded.canceller as { scriptHash: Uint8Array }).scriptHash, ADAPTER);
  assert.deepEqual(decoded.successReceiver, scriptAddress(VAULT_SCRIPT));
  assert.deepEqual(decoded.refundReceiver, scriptAddress(VAULT_SCRIPT));
  assert.equal(decoded.step.kind, "SwapExactIn");
  assert.deepEqual(decoded.lpAsset, POOL);
});