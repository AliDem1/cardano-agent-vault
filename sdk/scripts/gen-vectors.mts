/**
 * Wire-vector generator: proves TS→Aiken byte compatibility.
 *
 * Encodes the canonical fixtures with the SDK (Aiken-convention CBOR), then
 * emits `contracts/lib/wire_vectors.test.ak` — an Aiken test that feeds each
 * hex vector to `deserialise` + the GENERATED typed deserializer (the exact
 * on-chain decode path) and asserts equality with the Aiken-side fixture.
 *
 * Green `aiken check` on the generated file == the TypeScript encoder emits
 * bytes the validator accepts, field-for-field.
 *
 * Regenerate:  node --import tsx scripts/gen-vectors.mts   (from sdk/)
 * Drift guard: CI re-runs this and fails on a diff.
 */

import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import { encode, toHex } from "../src/cbor.js";
import {
  AllowanceDatum,
  ConfigDatum,
  VaultDatum,
  VaultRedeemer,
  encodeVaultDatumCbor,
  encodeVaultRedeemerCbor,
} from "../src/types.js";
import {
  buildSwapExactInOrder,
  encodeOrderDatumCbor,
  scriptAddress,
} from "../src/minswap.js";
import { fromHex } from "../src/cbor.js";

const h = (s: string): Uint8Array => fromHex(s);

// ---------------------------------------------------------------- fixtures
// (mirrored field-for-field by the Aiken template below — any drift fails
//  the generated tests, which is the point)

export const FIXTURE_CONFIG: ConfigDatum = {
  owners: [h("bb"), h("cc")],
  threshold: 1n,
  adapters: [{ adapterScript: h("dd"), orderScript: h("ee") }],
  paused: false,
};

export const FIXTURE_ALLOWANCE: AllowanceDatum = {
  agent: h("aa"),
  vaultScript: h("11"),
  txCaps: [{ key: { policyId: new Uint8Array(0), assetName: new Uint8Array(0) }, cap: 50_000_000n }],
  windowCap: [{ key: { policyId: new Uint8Array(0), assetName: new Uint8Array(0) }, cap: 100_000_000n }],
  windowStart: 1_000n,
  windowEnd: 2_000n,
  windowSpent: [],
  maxFee: 200_000n,
  grants: [
    {
      adapterScript: h("dd"),
      pools: [{ policyId: h("0a11c3"), assetName: h("0bee") }],
      steps: [0],
      maxBatcherFee: 2_000_000n,
      maxOrderTtl: 10_000n,
      maxCancelTip: 1_000_000n,
    },
  ],
  // E30 pin fixture: 32-byte tx id + output index (mirrored in the Aiken template).
  configRef: [h("1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef"), 1n],
};

export const FIXTURE_ORDER = buildSwapExactInOrder({
  pool: { policyId: h("0a11c3"), assetName: h("0bee") },
  aToBDirection: true,
  swapAmount: 500n,
  minimumReceive: 181n,
  cancellerScript: h("dd"),
  vaultAddress: scriptAddress(h("11")),
  maxBatcherFee: 2_000_000n,
  expiry: 1_500n,
  maxCancelTip: 500_000n,
});

export const FIXTURE_REDEEMER: VaultRedeemer = {
  kind: "OwnerManage",
  action: { kind: "UpdateConfig", config: FIXTURE_CONFIG },
};

// ---------------------------------------------------------------- encode

const hexOf = (c: Parameters<typeof encode>[0]): string => toHex(encode(c));

const hexVaultAllowance = hexOf(encodeVaultDatumCbor({ kind: "Allowance", allowance: FIXTURE_ALLOWANCE }));
const hexVaultConfig = hexOf(encodeVaultDatumCbor({ kind: "Config", config: FIXTURE_CONFIG }));
const hexRedeemer = hexOf(encodeVaultRedeemerCbor(FIXTURE_REDEEMER));
const hexOrder = hexOf(encodeOrderDatumCbor(FIXTURE_ORDER));

// ---------------------------------------------------------------- emit Aiken

const ak = `/// WIRE-COMPATIBILITY VECTORS — GENERATED FILE. DO NOT EDIT BY HAND.
///
/// Regenerate:  cd sdk && node --import tsx scripts/gen-vectors.mts
///
/// Each test feeds a TypeScript-encoded hex vector into Aiken's
/// \`deserialise\` + the GENERATED typed deserializer (the exact on-chain
/// decode path) and asserts equality with the Aiken-side fixture. Green
/// \`aiken check\` == the TS SDK emits bytes the validator accepts.

use aiken/cbor.{deserialise}
use cardano/address.{from_script}
use minswap_types.{
  EODNoDatum, MAsset, MOrderDatum, OAMWithdrawScript, SAOSpecificAmount, SwapExactIn,
}
use types.{
  AdapterGrant, AdapterRef, Allowance, AllowanceDatum, AssetCap, AssetKey, Config, ConfigDatum,
  OwnerManage, UpdateConfig, VaultDatum, VaultRedeemer,
}

fn fixture_config() -> ConfigDatum {
  ConfigDatum {
    owners: [#"bb", #"cc"],
    threshold: 1,
    adapters: [AdapterRef { adapter_script: #"dd", order_script: #"ee" }],
    paused: False,
  }
}

fn fixture_allowance() -> AllowanceDatum {
  AllowanceDatum {
    agent: #"aa",
    vault_script: #"11",
    tx_caps: [AssetCap { key: AssetKey { policy_id: #"", asset_name: #"" }, cap: 50_000_000 }],
    window_cap: [AssetCap { key: AssetKey { policy_id: #"", asset_name: #"" }, cap: 100_000_000 }],
    window_start: 1_000,
    window_end: 2_000,
    window_spent: [],
    max_fee: 200_000,
    grants: [
      AdapterGrant {
        adapter_script: #"dd",
        pools: [AssetKey { policy_id: #"0a11c3", asset_name: #"0bee" }],
        steps: [0],
        max_batcher_fee: 2_000_000,
        max_order_ttl: 10_000,
        max_cancel_tip: 1_000_000,
      },
    ],
    config_ref: (#"1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef", 1),
  }
}

fn fixture_order() -> MOrderDatum {
  MOrderDatum {
    canceller: OAMWithdrawScript { script_hash: #"dd" },
    refund_receiver: from_script(#"11"),
    refund_receiver_datum: EODNoDatum,
    success_receiver: from_script(#"11"),
    success_receiver_datum: EODNoDatum,
    lp_asset: MAsset { policy_id: #"0a11c3", asset_name: #"0bee" },
    step: SwapExactIn {
      a_to_b_direction: True,
      swap_amount_option: SAOSpecificAmount { swap_amount: 500 },
      minimum_receive: 181,
      killable: True,
    },
    max_batcher_fee: 2_000_000,
    expiry_setting_opt: Some((1_500, 500_000)),
  }
}

test ts_wire_allowance_datum() {
  when deserialise(#"${hexVaultAllowance}") is {
    Some(d) -> {
      expect vd: VaultDatum = d
      when vd is {
        Allowance(a) -> a == fixture_allowance()
        _ -> False
      }
    }
    None -> False
  }
}

test ts_wire_config_datum() {
  when deserialise(#"${hexVaultConfig}") is {
    Some(d) -> {
      expect vd: VaultDatum = d
      when vd is {
        Config(c) -> c == fixture_config()
        _ -> False
      }
    }
    None -> False
  }
}

test ts_wire_order_datum() {
  when deserialise(#"${hexOrder}") is {
    Some(d) -> {
      expect od: MOrderDatum = d
      od == fixture_order()
    }
    None -> False
  }
}

test ts_wire_redeemer() {
  when deserialise(#"${hexRedeemer}") is {
    Some(d) -> {
      expect r: VaultRedeemer = d
      when r is {
        OwnerManage { action } ->
          when action is {
            UpdateConfig { config } -> config == fixture_config()
            _ -> False
          }
        _ -> False
      }
    }
    None -> False
  }
}
`;

const outPath = join(dirname(fileURLToPath(import.meta.url)), "../../contracts/lib/wire_vectors.test.ak");
writeFileSync(outPath, ak);
console.log(`wrote ${outPath}`);
console.log(`  allowance hex: ${hexVaultAllowance.length / 2} bytes`);
console.log(`  config hex:    ${hexVaultConfig.length / 2} bytes`);
console.log(`  order hex:     ${hexOrder.length / 2} bytes`);
console.log(`  redeemer hex:  ${hexRedeemer.length / 2} bytes`);