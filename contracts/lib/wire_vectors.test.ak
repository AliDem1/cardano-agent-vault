/// WIRE-COMPATIBILITY VECTORS — GENERATED FILE. DO NOT EDIT BY HAND.
///
/// Regenerate:  cd sdk && node --import tsx scripts/gen-vectors.mts
///
/// Each test feeds a TypeScript-encoded hex vector into Aiken's
/// `deserialise` + the GENERATED typed deserializer (the exact on-chain
/// decode path) and asserts equality with the Aiken-side fixture. Green
/// `aiken check` == the TS SDK emits bytes the validator accepts.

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
  when deserialise(#"d87a9fd8799f41aa41119fd8799fd8799f4040ff1a02faf080ffff9fd8799fd8799f4040ff1a05f5e100ffff1903e81907d0801a00030d409fd8799f41dd9fd8799f430a11c3420beeffff9f00ff1a001e84801927101a000f4240ffff9f58201234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef01ffffff") is {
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
  when deserialise(#"d8799fd8799f9f41bb41ccff019fd8799f41dd41eeffffd87980ffff") is {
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
  when deserialise(#"d8799fd87b9f41ddffd8799fd87a9f4111ffd87a80ffd87980d8799fd87a9f4111ffd87a80ffd87980d8799f430a11c3420beeffd8799fd87a80d8799f1901f4ff18b5d87a80ff1a001e8480d8799f9f1905dc1a0007a120ffffff") is {
    Some(d) -> {
      expect od: MOrderDatum = d
      od == fixture_order()
    }
    None -> False
  }
}

test ts_wire_redeemer() {
  when deserialise(#"d87b9fd87a9fd8799f9f41bb41ccff019fd8799f41dd41eeffffd87980ffffff") is {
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
