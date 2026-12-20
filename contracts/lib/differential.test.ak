/// DIFFERENTIAL MIRROR↔CHAIN TESTS — GENERATED FILE. DO NOT EDIT BY HAND.
///
/// Regenerate:  node --import tsx scripts/gen-differential-tests.mts
///
/// Each test builds the tx + datum for one scenario, runs the chain's
/// `vault_spend`, and asserts the verdict EQUALS the TS mirror's verdict
/// (computed at generation time). Green == mirror and chain agree on every
/// scenario. RED == a mirror↔chain divergence: investigate which side is wrong.

use aiken/cbor.{deserialise, serialise}
use aiken/interval
use cardano/address.{Address, from_script}
use cardano/assets.{Assets, add, ada_asset_name, ada_policy_id, from_lovelace}
use cardano/transaction.{InlineDatum, Input, NoDatum, Output, OutputReference, Transaction, placeholder}
use types.{AdapterGrant, AdapterRef, AllowanceDatum, AssetCap, AssetKey, ConfigDatum, VaultDatum, AgentSpend}
use vault_logic.{vault_spend}
use minswap_rules.{placement_ok}
use minswap_types.{MOrderDatum, PlaceOrder}

const txid: ByteArray = #"0000000000000000000000000000000000000000000000000000000000000000"
const agent: ByteArray = #"aa"
const owner1: ByteArray = #"bb"
const vault_hash: ByteArray = #"11"

fn to_data(v: VaultDatum) -> Data {
  expect Some(d) = deserialise(serialise(v))
  d
}

fn ada_cap(cap: Int) -> AssetCap {
  AssetCap { key: AssetKey { policy_id: ada_policy_id, asset_name: ada_asset_name }, cap }
}

fn vault_address() -> Address {
  from_script(vault_hash)
}

fn base_config() -> ConfigDatum {
  ConfigDatum { owners: [owner1], threshold: 1, adapters: [], paused: False }
}

fn base_allowance(spent: List<AssetCap>, grants: List<AdapterGrant>) -> AllowanceDatum {
  AllowanceDatum {
    agent,
    vault_script: vault_hash,
    tx_caps: [],
    window_cap: [],
    window_start: 1_000,
    window_end: 2_000,
    window_spent: spent,
    max_fee: 200_000,
    grants,
    config_ref: (txid, 1),
  }
}

fn mk_output(address: Address, value: Assets, vd: Option<VaultDatum>) -> Output {
  Output {
    address,
    value,
    datum:
      when vd is {
        Some(v) -> InlineDatum(to_data(v))
        None -> NoDatum
      },
    reference_script: None,
  }
}

fn mk_input(address: Address, value: Assets, vd: Option<VaultDatum>, index: Int) -> Input {
  Input {
    output_reference: OutputReference { transaction_id: txid, output_index: index },
    output: mk_output(address, value, vd),
  }
}

fn order_to_data(od: MOrderDatum) -> Data {
  expect Some(d) = deserialise(serialise(od))
  d
}

fn adapter_address() -> Address {
  from_script(#"dd")
}

fn order_address() -> Address {
  from_script(#"ee")
}

fn trigger_ref() -> OutputReference {
  OutputReference { transaction_id: txid, output_index: 2 }
}

/// baseline_ok: 10 ADA spend under 50/100 caps, fee under max, validity in window
/// mirror verdict: OK → expect vault_spend == True
test diff_baseline_ok() {
  let allow =
    AllowanceDatum {
      ..base_allowance([], []),
      tx_caps: [ada_cap(50000000)],
      window_cap: [ada_cap(100000000)],
    }
  let cont =
    AllowanceDatum {
      ..base_allowance([ada_cap(10000000)], []),
      tx_caps: [ada_cap(50000000)],
      window_cap: [ada_cap(100000000)],
    }
  let cfg = ConfigDatum { ..base_config(), paused: False }
  let tx = Transaction {
    ..placeholder,
    inputs: [mk_input(vault_address(), from_lovelace(100_000_000), Some(VaultDatum.Allowance(allow)), 0)],
    reference_inputs: [mk_input(vault_address(), from_lovelace(2_000_000), Some(VaultDatum.Config(cfg)), 1)],
    outputs: [mk_output(vault_address(), from_lovelace(90000000), Some(VaultDatum.Allowance(cont)))],
    extra_signatories: [agent],
    validity_range: interval.between(1000, 2000),
    fee: 170000,
  }
  vault_spend(Some(VaultDatum.Allowance(allow)), AgentSpend, tx) == True
}

/// tx_cap_exceeded: 60 ADA spend vs 50 ADA tx cap
/// mirror verdict: TX_CAP_EXCEEDED → expect vault_spend == False
test diff_tx_cap_exceeded() {
  let allow =
    AllowanceDatum {
      ..base_allowance([], []),
      tx_caps: [ada_cap(50000000)],
      window_cap: [ada_cap(100000000)],
    }
  let cont =
    AllowanceDatum {
      ..base_allowance([ada_cap(60000000)], []),
      tx_caps: [ada_cap(50000000)],
      window_cap: [ada_cap(100000000)],
    }
  let cfg = ConfigDatum { ..base_config(), paused: False }
  let tx = Transaction {
    ..placeholder,
    inputs: [mk_input(vault_address(), from_lovelace(100_000_000), Some(VaultDatum.Allowance(allow)), 0)],
    reference_inputs: [mk_input(vault_address(), from_lovelace(2_000_000), Some(VaultDatum.Config(cfg)), 1)],
    outputs: [mk_output(vault_address(), from_lovelace(40000000), Some(VaultDatum.Allowance(cont)))],
    extra_signatories: [agent],
    validity_range: interval.between(1000, 2000),
    fee: 170000,
  }
  vault_spend(Some(VaultDatum.Allowance(allow)), AgentSpend, tx) == False
}

/// window_cap_exceeded: 40 ADA spend + 70 prior = 110 vs 100 window cap (tx cap 50 not breached)
/// mirror verdict: WINDOW_CAP_EXCEEDED → expect vault_spend == False
test diff_window_cap_exceeded() {
  let allow =
    AllowanceDatum {
      ..base_allowance([ada_cap(70000000)], []),
      tx_caps: [ada_cap(50000000)],
      window_cap: [ada_cap(100000000)],
    }
  let cont =
    AllowanceDatum {
      ..base_allowance([ada_cap(110000000)], []),
      tx_caps: [ada_cap(50000000)],
      window_cap: [ada_cap(100000000)],
    }
  let cfg = ConfigDatum { ..base_config(), paused: False }
  let tx = Transaction {
    ..placeholder,
    inputs: [mk_input(vault_address(), from_lovelace(100_000_000), Some(VaultDatum.Allowance(allow)), 0)],
    reference_inputs: [mk_input(vault_address(), from_lovelace(2_000_000), Some(VaultDatum.Config(cfg)), 1)],
    outputs: [mk_output(vault_address(), from_lovelace(60000000), Some(VaultDatum.Allowance(cont)))],
    extra_signatories: [agent],
    validity_range: interval.between(1000, 2000),
    fee: 170000,
  }
  vault_spend(Some(VaultDatum.Allowance(allow)), AgentSpend, tx) == False
}

/// missing_tx_cap: ADA outflow with NO ADA tx-cap entry
/// mirror verdict: ADA_CAP_MISSING → expect vault_spend == False
test diff_missing_tx_cap() {
  let allow =
    AllowanceDatum {
      ..base_allowance([], []),
      tx_caps: [],
      window_cap: [ada_cap(100000000)],
    }
  let cont =
    AllowanceDatum {
      ..base_allowance([ada_cap(10000000)], []),
      tx_caps: [],
      window_cap: [ada_cap(100000000)],
    }
  let cfg = ConfigDatum { ..base_config(), paused: False }
  let tx = Transaction {
    ..placeholder,
    inputs: [mk_input(vault_address(), from_lovelace(100_000_000), Some(VaultDatum.Allowance(allow)), 0)],
    reference_inputs: [mk_input(vault_address(), from_lovelace(2_000_000), Some(VaultDatum.Config(cfg)), 1)],
    outputs: [mk_output(vault_address(), from_lovelace(90000000), Some(VaultDatum.Allowance(cont)))],
    extra_signatories: [agent],
    validity_range: interval.between(1000, 2000),
    fee: 170000,
  }
  vault_spend(Some(VaultDatum.Allowance(allow)), AgentSpend, tx) == False
}

/// missing_window_cap: ADA tx cap present but NO window-cap entry
/// mirror verdict: INVARIANT_MISSING_WINDOW_CAP, WINDOW_CAP_MISSING → expect vault_spend == False
test diff_missing_window_cap() {
  let allow =
    AllowanceDatum {
      ..base_allowance([], []),
      tx_caps: [ada_cap(50000000)],
      window_cap: [],
    }
  let cont =
    AllowanceDatum {
      ..base_allowance([ada_cap(10000000)], []),
      tx_caps: [ada_cap(50000000)],
      window_cap: [],
    }
  let cfg = ConfigDatum { ..base_config(), paused: False }
  let tx = Transaction {
    ..placeholder,
    inputs: [mk_input(vault_address(), from_lovelace(100_000_000), Some(VaultDatum.Allowance(allow)), 0)],
    reference_inputs: [mk_input(vault_address(), from_lovelace(2_000_000), Some(VaultDatum.Config(cfg)), 1)],
    outputs: [mk_output(vault_address(), from_lovelace(90000000), Some(VaultDatum.Allowance(cont)))],
    extra_signatories: [agent],
    validity_range: interval.between(1000, 2000),
    fee: 170000,
  }
  vault_spend(Some(VaultDatum.Allowance(allow)), AgentSpend, tx) == False
}

/// fee_over_max: fee 999M vs max_fee 200k
/// mirror verdict: FEE_CAP → expect vault_spend == False
test diff_fee_over_max() {
  let allow =
    AllowanceDatum {
      ..base_allowance([], []),
      tx_caps: [ada_cap(50000000)],
      window_cap: [ada_cap(100000000)],
    }
  let cont =
    AllowanceDatum {
      ..base_allowance([ada_cap(10000000)], []),
      tx_caps: [ada_cap(50000000)],
      window_cap: [ada_cap(100000000)],
    }
  let cfg = ConfigDatum { ..base_config(), paused: False }
  let tx = Transaction {
    ..placeholder,
    inputs: [mk_input(vault_address(), from_lovelace(100_000_000), Some(VaultDatum.Allowance(allow)), 0)],
    reference_inputs: [mk_input(vault_address(), from_lovelace(2_000_000), Some(VaultDatum.Config(cfg)), 1)],
    outputs: [mk_output(vault_address(), from_lovelace(90000000), Some(VaultDatum.Allowance(cont)))],
    extra_signatories: [agent],
    validity_range: interval.between(1000, 2000),
    fee: 999000000,
  }
  vault_spend(Some(VaultDatum.Allowance(allow)), AgentSpend, tx) == False
}

/// paused: config paused → kill switch
/// mirror verdict: PAUSED → expect vault_spend == False
test diff_paused() {
  let allow =
    AllowanceDatum {
      ..base_allowance([], []),
      tx_caps: [ada_cap(50000000)],
      window_cap: [ada_cap(100000000)],
    }
  let cont =
    AllowanceDatum {
      ..base_allowance([ada_cap(10000000)], []),
      tx_caps: [ada_cap(50000000)],
      window_cap: [ada_cap(100000000)],
    }
  let cfg = ConfigDatum { ..base_config(), paused: True }
  let tx = Transaction {
    ..placeholder,
    inputs: [mk_input(vault_address(), from_lovelace(100_000_000), Some(VaultDatum.Allowance(allow)), 0)],
    reference_inputs: [mk_input(vault_address(), from_lovelace(2_000_000), Some(VaultDatum.Config(cfg)), 1)],
    outputs: [mk_output(vault_address(), from_lovelace(90000000), Some(VaultDatum.Allowance(cont)))],
    extra_signatories: [agent],
    validity_range: interval.between(1000, 2000),
    fee: 170000,
  }
  vault_spend(Some(VaultDatum.Allowance(allow)), AgentSpend, tx) == False
}

/// window_violation: validity [5000,6000] outside window [1000,2000]
/// mirror verdict: WINDOW_VIOLATION → expect vault_spend == False
test diff_window_violation() {
  let allow =
    AllowanceDatum {
      ..base_allowance([], []),
      tx_caps: [ada_cap(50000000)],
      window_cap: [ada_cap(100000000)],
    }
  let cont =
    AllowanceDatum {
      ..base_allowance([ada_cap(10000000)], []),
      tx_caps: [ada_cap(50000000)],
      window_cap: [ada_cap(100000000)],
    }
  let cfg = ConfigDatum { ..base_config(), paused: False }
  let tx = Transaction {
    ..placeholder,
    inputs: [mk_input(vault_address(), from_lovelace(100_000_000), Some(VaultDatum.Allowance(allow)), 0)],
    reference_inputs: [mk_input(vault_address(), from_lovelace(2_000_000), Some(VaultDatum.Config(cfg)), 1)],
    outputs: [mk_output(vault_address(), from_lovelace(90000000), Some(VaultDatum.Allowance(cont)))],
    extra_signatories: [agent],
    validity_range: interval.between(5000, 6000),
    fee: 170000,
  }
  vault_spend(Some(VaultDatum.Allowance(allow)), AgentSpend, tx) == False
}

/// invariant_tx_gt_window: tx cap 60 > window cap 50 (grant-time invariant re-checked at spend)
/// mirror verdict: INVARIANT_TX_GT_WINDOW → expect vault_spend == False
test diff_invariant_tx_gt_window() {
  let allow =
    AllowanceDatum {
      ..base_allowance([], []),
      tx_caps: [ada_cap(60000000)],
      window_cap: [ada_cap(50000000)],
    }
  let cont =
    AllowanceDatum {
      ..base_allowance([ada_cap(10000000)], []),
      tx_caps: [ada_cap(60000000)],
      window_cap: [ada_cap(50000000)],
    }
  let cfg = ConfigDatum { ..base_config(), paused: False }
  let tx = Transaction {
    ..placeholder,
    inputs: [mk_input(vault_address(), from_lovelace(100_000_000), Some(VaultDatum.Allowance(allow)), 0)],
    reference_inputs: [mk_input(vault_address(), from_lovelace(2_000_000), Some(VaultDatum.Config(cfg)), 1)],
    outputs: [mk_output(vault_address(), from_lovelace(90000000), Some(VaultDatum.Allowance(cont)))],
    extra_signatories: [agent],
    validity_range: interval.between(1000, 2000),
    fee: 170000,
  }
  vault_spend(Some(VaultDatum.Allowance(allow)), AgentSpend, tx) == False
}

/// boundary_tx_cap_exact: spend EXACTLY at tx cap (inclusive boundary must PASS)
/// mirror verdict: OK → expect vault_spend == True
test diff_boundary_tx_cap_exact() {
  let allow =
    AllowanceDatum {
      ..base_allowance([], []),
      tx_caps: [ada_cap(50000000)],
      window_cap: [ada_cap(100000000)],
    }
  let cont =
    AllowanceDatum {
      ..base_allowance([ada_cap(50000000)], []),
      tx_caps: [ada_cap(50000000)],
      window_cap: [ada_cap(100000000)],
    }
  let cfg = ConfigDatum { ..base_config(), paused: False }
  let tx = Transaction {
    ..placeholder,
    inputs: [mk_input(vault_address(), from_lovelace(100_000_000), Some(VaultDatum.Allowance(allow)), 0)],
    reference_inputs: [mk_input(vault_address(), from_lovelace(2_000_000), Some(VaultDatum.Config(cfg)), 1)],
    outputs: [mk_output(vault_address(), from_lovelace(50000000), Some(VaultDatum.Allowance(cont)))],
    extra_signatories: [agent],
    validity_range: interval.between(1000, 2000),
    fee: 170000,
  }
  vault_spend(Some(VaultDatum.Allowance(allow)), AgentSpend, tx) == True
}

/// boundary_window_exact: prior+spend EXACTLY at window cap (inclusive boundary must PASS)
/// mirror verdict: OK → expect vault_spend == True
test diff_boundary_window_exact() {
  let allow =
    AllowanceDatum {
      ..base_allowance([ada_cap(70000000)], []),
      tx_caps: [ada_cap(50000000)],
      window_cap: [ada_cap(100000000)],
    }
  let cont =
    AllowanceDatum {
      ..base_allowance([ada_cap(100000000)], []),
      tx_caps: [ada_cap(50000000)],
      window_cap: [ada_cap(100000000)],
    }
  let cfg = ConfigDatum { ..base_config(), paused: False }
  let tx = Transaction {
    ..placeholder,
    inputs: [mk_input(vault_address(), from_lovelace(100_000_000), Some(VaultDatum.Allowance(allow)), 0)],
    reference_inputs: [mk_input(vault_address(), from_lovelace(2_000_000), Some(VaultDatum.Config(cfg)), 1)],
    outputs: [mk_output(vault_address(), from_lovelace(70000000), Some(VaultDatum.Allowance(cont)))],
    extra_signatories: [agent],
    validity_range: interval.between(1000, 2000),
    fee: 170000,
  }
  vault_spend(Some(VaultDatum.Allowance(allow)), AgentSpend, tx) == True
}

/// boundary_fee_exact: fee EXACTLY at max_fee (inclusive boundary must PASS)
/// mirror verdict: OK → expect vault_spend == True
test diff_boundary_fee_exact() {
  let allow =
    AllowanceDatum {
      ..base_allowance([], []),
      tx_caps: [ada_cap(50000000)],
      window_cap: [ada_cap(100000000)],
    }
  let cont =
    AllowanceDatum {
      ..base_allowance([ada_cap(10000000)], []),
      tx_caps: [ada_cap(50000000)],
      window_cap: [ada_cap(100000000)],
    }
  let cfg = ConfigDatum { ..base_config(), paused: False }
  let tx = Transaction {
    ..placeholder,
    inputs: [mk_input(vault_address(), from_lovelace(100_000_000), Some(VaultDatum.Allowance(allow)), 0)],
    reference_inputs: [mk_input(vault_address(), from_lovelace(2_000_000), Some(VaultDatum.Config(cfg)), 1)],
    outputs: [mk_output(vault_address(), from_lovelace(90000000), Some(VaultDatum.Allowance(cont)))],
    extra_signatories: [agent],
    validity_range: interval.between(1000, 2000),
    fee: 200000,
  }
  vault_spend(Some(VaultDatum.Allowance(allow)), AgentSpend, tx) == True
}

/// zero_outflow: 0 ADA outflow entry — parity probe for the historical zero-outflow divergence: the mirror SKIPS zero deltas and the chain EXCLUDES delta==0 from accounting, so both ACCEPT.
/// mirror verdict: OK → expect vault_spend == True
test diff_zero_outflow() {
  let allow =
    AllowanceDatum {
      ..base_allowance([], []),
      tx_caps: [ada_cap(50000000)],
      window_cap: [ada_cap(100000000)],
    }
  let cont =
    AllowanceDatum {
      ..base_allowance([], []),
      tx_caps: [ada_cap(50000000)],
      window_cap: [ada_cap(100000000)],
    }
  let cfg = ConfigDatum { ..base_config(), paused: False }
  let tx = Transaction {
    ..placeholder,
    inputs: [mk_input(vault_address(), from_lovelace(100_000_000), Some(VaultDatum.Allowance(allow)), 0)],
    reference_inputs: [mk_input(vault_address(), from_lovelace(2_000_000), Some(VaultDatum.Config(cfg)), 1)],
    outputs: [mk_output(vault_address(), from_lovelace(100000000), Some(VaultDatum.Allowance(cont)))],
    extra_signatories: [agent],
    validity_range: interval.between(1000, 2000),
    fee: 170000,
  }
  vault_spend(Some(VaultDatum.Allowance(allow)), AgentSpend, tx) == True
}

/// negative_outflow: negative ADA outflow (continuation > input = value creation) — both must reject
/// mirror verdict: NONPOSITIVE_OUTFLOW → expect vault_spend == False
test diff_negative_outflow() {
  let allow =
    AllowanceDatum {
      ..base_allowance([], []),
      tx_caps: [ada_cap(50000000)],
      window_cap: [ada_cap(100000000)],
    }
  let cont =
    AllowanceDatum {
      ..base_allowance([], []),
      tx_caps: [ada_cap(50000000)],
      window_cap: [ada_cap(100000000)],
    }
  let cfg = ConfigDatum { ..base_config(), paused: False }
  let tx = Transaction {
    ..placeholder,
    inputs: [mk_input(vault_address(), from_lovelace(100_000_000), Some(VaultDatum.Allowance(allow)), 0)],
    reference_inputs: [mk_input(vault_address(), from_lovelace(2_000_000), Some(VaultDatum.Config(cfg)), 1)],
    outputs: [mk_output(vault_address(), from_lovelace(101000000), Some(VaultDatum.Allowance(cont)))],
    extra_signatories: [agent],
    validity_range: interval.between(1000, 2000),
    fee: 170000,
  }
  vault_spend(Some(VaultDatum.Allowance(allow)), AgentSpend, tx) == False
}

// ================================================================= builder ↔ adapter legality

test builder_datum_accepted_by_adapter() {
  // The SDK's buildSwapExactInOrder output (TS-encoded CBOR below) must be
  // ACCEPTED by the adapter's placement rules — closes the builder↔adapter
  // loop (the builder is "legal by construction"; this proves it end-to-end
  // against the real validator rules, not by inspection).
  let od_hex = #"d8799fd87b9f41ddffd8799fd87a9f4111ffd87a80ffd87980d8799fd87a9f4111ffd87a80ffd87980d8799f430a11c3420beeffd8799fd87a80d8799f1901f4ff01d87a80ff1a001e8480d8799f9f1905dc1a0007a120ffffff"
  when deserialise(od_hex) is {
    Some(d) -> {
      expect od: MOrderDatum = d
      let grant =
        AdapterGrant {
          adapter_script: #"dd",
          pools: [AssetKey { policy_id: #"0a11c3", asset_name: #"0bee" }],
          steps: [0],
          max_batcher_fee: 2_000_000,
          max_order_ttl: 10_000,
          max_cancel_tip: 1_000_000,
        }
      let allow = AllowanceDatum { ..base_allowance([], []), grants: [grant] }
      let cfg =
        ConfigDatum {
          ..base_config(),
          adapters: [AdapterRef { adapter_script: #"dd", order_script: #"ee" }],
        }
      let tx = Transaction {
        ..placeholder,
        inputs: [
          mk_input(vault_address(), from_lovelace(100_000_000), Some(VaultDatum.Allowance(allow)), 0),
          mk_input(adapter_address(), from_lovelace(1_500_000), None, 2),
        ],
        reference_inputs: [mk_input(vault_address(), from_lovelace(2_000_000), Some(VaultDatum.Config(cfg)), 1)],
        outputs: [
          Output {
            address: order_address(),
            value: from_lovelace(3_000_000) |> add(#"0a11c3", #"0bee", 500),
            datum: InlineDatum(order_to_data(od)),
            reference_script: None,
          },
          mk_output(adapter_address(), from_lovelace(1_500_000), None),
        ],
        extra_signatories: [agent],
        validity_range: interval.between(1_000, 2_000),
      }
      placement_ok(None, PlaceOrder, trigger_ref(), tx)
    }
    None -> False
  }
}

