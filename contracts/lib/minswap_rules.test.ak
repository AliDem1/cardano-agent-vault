/// Test suite for the Minswap V2 adapter — the placement rule matrix.
///
/// Synthetic datums go through the proven serialise → deserialise → typed
/// expect chain (the same mechanism the adapter uses on-chain).
///
/// ⚠ OQ-2 GATE: synthetic round-trips prove the RULE LOGIC. They do NOT
/// prove wire compatibility with real Minswap order datums (their stdlib
/// generation may encode Address/Option differently). Golden vectors from
/// REAL preprod/mainnet order datums (README example txs) are a MANDATORY
/// gate before preprod use — tracked in docs/THREAT_MODEL.md.

use aiken/cbor.{deserialise, serialise}
use aiken/interval
use cardano/address.{Address, Script, from_script, from_verification_key}
use cardano/assets.{AssetName, PolicyId, Assets, add, from_asset, from_lovelace}
use cardano/transaction.{
  InlineDatum, Input, NoDatum, Output, OutputReference, Transaction, placeholder,
}
use types.{
  AdapterGrant, AdapterRef, AllowanceDatum, AssetCap, AssetKey, ConfigDatum,
  VaultDatum,
}
use minswap_rules.{placement_ok}
use minswap_types.{
  DAOAll, DAOSpecificAmount, Deposit, Donation, EODNoDatum, MAsset, MOrderDatum, MOrderStep,
  MSwapRouting, OAMSignature, OAMWithdrawScript, OCO, PartialSwap, PlaceOrder, SAOAll,
  SAOSpecificAmount, StopLoss, SwapExactIn, SwapExactOut, SwapMultiRouting, WAOAll,
  WAOSpecificAmount, Withdraw, WithdrawImbalance, ZapOut,
}

// ================================================================= fixtures

const txid: ByteArray = #"0000000000000000000000000000000000000000000000000000000000000000"
const agent: ByteArray = #"aa"
const vault_hash: ByteArray = #"11"
const adapter_hash: ByteArray = #"dd"
const order_hash: ByteArray = #"ee"
const pool_policy: PolicyId = #"0a11c3"
const pool_name: AssetName = #"0bee"

const swap_qty: Int = 500
const cover_ada: Int = 3_000_000
const trigger_lovelace: Int = 1_500_000
const cfg_ada: Int = 2_000_000
const allow_ada: Int = 100_000_000

fn trigger_ref() -> OutputReference {
  OutputReference { transaction_id: txid, output_index: 2 }
}

fn to_data(v: VaultDatum) -> Data {
  expect Some(d) = deserialise(serialise(v))
  d
}

fn order_to_data(od: MOrderDatum) -> Data {
  expect Some(d) = deserialise(serialise(od))
  d
}

fn ada_cap(cap: Int) -> AssetCap {
  AssetCap {
    key: AssetKey { policy_id: #"", asset_name: #"" },
    cap,
  }
}

fn base_config() -> ConfigDatum {
  ConfigDatum {
    owners: [agent],
    threshold: 1,
    adapters: [AdapterRef { adapter_script: adapter_hash, order_script: order_hash }],
    paused: False,
  }
}

fn base_grant() -> AdapterGrant {
  AdapterGrant {
    adapter_script: adapter_hash,
    pools: [AssetKey { policy_id: pool_policy, asset_name: pool_name }],
    steps: [0],
    max_batcher_fee: 2_000_000,
    max_order_ttl: 10_000,
    max_cancel_tip: 1_000_000,
  }
}

fn base_allowance() -> AllowanceDatum {
  AllowanceDatum {
    agent,
    vault_script: vault_hash,
    tx_caps: [ada_cap(50_000_000)],
    window_cap: [ada_cap(100_000_000)],
    window_start: 1_000,
    window_end: 2_000,
    window_spent: [],
    max_fee: 200_000,
    grants: [base_grant()],
    // E30 pin: scenario_tx's config reference identity is (txid, 1).
    config_ref: (txid, 1),
  }
}

fn valid_order(swap_amount: Int) -> MOrderDatum {
  MOrderDatum {
    canceller: OAMWithdrawScript { script_hash: adapter_hash },
    refund_receiver: from_script(vault_hash),
    refund_receiver_datum: EODNoDatum,
    success_receiver: from_script(vault_hash),
    success_receiver_datum: EODNoDatum,
    lp_asset: MAsset { policy_id: pool_policy, asset_name: pool_name },
    step: SwapExactIn {
      a_to_b_direction: True,
      swap_amount_option: SAOSpecificAmount { swap_amount },
      minimum_receive: 1,
      killable: True,
    },
    max_batcher_fee: 2_000_000,
    expiry_setting_opt: Some((1_500, 500_000)),
  }
}

fn valid_order_value(qty: Int) -> Assets {
  from_lovelace(cover_ada) |> add(pool_policy, pool_name, qty)
}

fn mk_order_output(od: MOrderDatum, v: Assets, with_ref_script: Bool) -> Output {
  Output {
    address: from_script(order_hash),
    value: v,
    datum: InlineDatum(order_to_data(od)),
    reference_script:
      if with_ref_script { Some(#"11") } else { None },
  }
}

fn mk_output_at(address: Address, value: Assets) -> Output {
  Output { address, value, datum: NoDatum, reference_script: None }
}

fn mk_input_at(address: Address, value: Assets, vd: Option<VaultDatum>, index: Int) -> Input {
  let out =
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
  Input { output_reference: OutputReference { transaction_id: txid, output_index: index }, output: out }
}

/// Flexible scenario builder — each test flips exactly one knob.
fn scenario_tx(
  order: Option<MOrderDatum>,
  value: Option<Assets>,
  replacement: Bool,
  cfg: Option<ConfigDatum>,
  allow: Option<AllowanceDatum>,
  withdrawal: Bool,
  ref_script: Bool,
) -> Transaction {
  let inputs =
    when allow is {
      Some(a) -> [mk_input_at(vault_address(), from_lovelace(allow_ada), Some(VaultDatum.Allowance(a)), 0), trigger()]
      None -> [trigger()]
    }
  let refs =
    when cfg is {
      Some(c) -> [mk_input_at(vault_address(), from_lovelace(cfg_ada), Some(VaultDatum.Config(c)), 1)]
      None -> []
    }
  let v =
    when value is {
      Some(x) -> x
      None -> valid_order_value(swap_qty)
    }
  let order_outs =
    when order is {
      Some(od) -> [mk_order_output(od, v, ref_script)]
      None -> []
    }
  let replacement_outs =
    if replacement { [mk_output_at(adapter_address(), from_lovelace(trigger_lovelace))] } else { [] }
  let wdrs =
    if withdrawal { [Pair(Script(adapter_hash), 0)] } else { [] }
  Transaction {
    ..placeholder,
    inputs,
    reference_inputs: refs,
    outputs: append_lists(order_outs, replacement_outs),
    withdrawals: wdrs,
    extra_signatories: [agent],
    validity_range: interval.between(1_000, 2_000),
  }
}

fn append_lists(xs: List<Output>, ys: List<Output>) -> List<Output> {
  when xs is {
    [] -> ys
    [x, ..rest] -> [x, ..append_lists(rest, ys)]
  }
}

fn vault_address() -> Address {
  from_script(vault_hash)
}

fn adapter_address() -> Address {
  from_script(adapter_hash)
}

fn trigger() -> Input {
  mk_input_at(adapter_address(), from_lovelace(trigger_lovelace), None, 2)
}

fn run(order: Option<MOrderDatum>) -> Bool {
  let value = None
  let replacement = True
  let cfg = Some(base_config())
  let allow = Some(base_allowance())
  let withdrawal = False
  let ref_script = False
  placement_ok(None, PlaceOrder, trigger_ref(), scenario_tx(order, value, replacement, cfg, allow, withdrawal, ref_script))
}

fn run_with(order: MOrderDatum, value: Assets) -> Bool {
  let value_opt = Some(value)
  let replacement = True
  let cfg = Some(base_config())
  let allow = Some(base_allowance())
  let withdrawal = False
  let ref_script = False
  placement_ok(None, PlaceOrder, trigger_ref(), scenario_tx(Some(order), value_opt, replacement, cfg, allow, withdrawal, ref_script))
}

// ================================================================= wire round-trip

/// OQ-2 readiness: EVERY OrderStep variant must survive serialise →
/// deserialise → typed expect with field-identical equality. A mirror typo
/// here would silently mis-decode real Minswap datums (E19/OQ-2 class).
fn step_roundtrips(s: MOrderStep) -> Bool {
  when deserialise(serialise(s)) is {
    Some(d) -> {
      expect decoded: MOrderStep = d
      decoded == s
    }
    None -> False
  }
}

test order_step_variants_all_roundtrip() {
  let sao = SAOSpecificAmount { swap_amount: 100 }
  let sao_all = SAOAll { deducted_amount: 0 }
  let dao = DAOSpecificAmount { deposit_amount_a: 1, deposit_amount_b: 2 }
  let dao_all = DAOAll { deducted_amount_a: 3, deducted_amount_b: 4 }
  let wao = WAOSpecificAmount { withdrawal_lp_amount: 5 }
  let wao_all = WAOAll { deducted_amount_lp: 6 }
  let routing = MSwapRouting {
    lp_asset: MAsset { policy_id: #"0a11c3", asset_name: #"0bee" },
    a_to_b_direction: True,
  }
  step_roundtrips(SwapExactIn { a_to_b_direction: True, swap_amount_option: sao, minimum_receive: 1, killable: True }) &&
  step_roundtrips(StopLoss { a_to_b_direction: False, swap_amount_option: sao_all, stop_loss_receive: 2 }) &&
  step_roundtrips(OCO { a_to_b_direction: True, swap_amount_option: sao, minimum_receive: 3, stop_loss_receive: 4, killable: True }) &&
  step_roundtrips(SwapExactOut { a_to_b_direction: False, maximum_swap_amount_option: sao_all, expected_receive: 5, killable: False }) &&
  step_roundtrips(Deposit { deposit_amount_option: dao, minimum_lp: 6, killable: True }) &&
  step_roundtrips(Deposit { deposit_amount_option: dao_all, minimum_lp: 7, killable: False }) &&
  step_roundtrips(Withdraw { withdrawal_amount_option: wao, minimum_asset_a: 8, minimum_asset_b: 9, killable: True }) &&
  step_roundtrips(Withdraw { withdrawal_amount_option: wao_all, minimum_asset_a: 10, minimum_asset_b: 11, killable: False }) &&
  step_roundtrips(ZapOut { a_to_b_direction: True, withdrawal_amount_option: wao, minimum_receive: 12, killable: True }) &&
  step_roundtrips(PartialSwap { a_to_b_direction: False, total_swap_amount: 13, io_ratio_numerator: 1, io_ratio_denominator: 2, hops: 3, minimum_swap_amount_required: 14, max_batcher_fee_each_time: 15 }) &&
  step_roundtrips(WithdrawImbalance { withdrawal_amount_option: wao, ratio_asset_a: 16, ratio_asset_b: 17, minimum_asset_a: 18, killable: True }) &&
  step_roundtrips(SwapMultiRouting { routings: [routing], swap_amount_option: sao, minimum_receive: 19 }) &&
  step_roundtrips(Donation)
}

test order_datum_roundtrip() {
  let od = valid_order(swap_qty)
  expect Some(d) = deserialise(serialise(od))
  expect decoded: MOrderDatum = d
  decoded.max_batcher_fee == 2_000_000 &&
  decoded.refund_receiver == from_script(vault_hash) &&
  decoded.success_receiver == from_script(vault_hash) &&
  decoded.expiry_setting_opt == Some((1_500, 500_000))
}

// ================================================================= happy path

test placement_valid() {
  run(Some(valid_order(swap_qty)))
}

test placement_two_valid_orders() {
  let cfg = Some(base_config())
  let allow = Some(base_allowance())
  let od1 = valid_order(swap_qty)
  let od2 = valid_order(swap_qty)
  let tx = Transaction {
    ..scenario_tx(Some(od1), None, True, cfg, allow, False, False),
    outputs: [
      mk_order_output(od1, valid_order_value(swap_qty), False),
      mk_order_output(od2, valid_order_value(swap_qty), False),
      mk_output_at(adapter_address(), from_lovelace(trigger_lovelace)),
    ],
  }
  placement_ok(None, PlaceOrder, trigger_ref(), tx)
}

// ================================================================= E30 config pin

test placement_pinned_config_required() {
  // E30 (defense in depth): the referenced config must BE the allowance's
  // pinned UTxO — a planted look-alike at a different identity is refused
  // even with valid content. (The vault side enforces the same pin; the
  // adapter authenticates every config reader uniformly.)
  let od = valid_order(swap_qty)
  let tx = scenario_tx(Some(od), None, True, Some(base_config()), Some(base_allowance()), False, False)
  let planted = Transaction {
    ..tx,
    reference_inputs: [mk_input_at(vault_address(), from_lovelace(cfg_ada), Some(VaultDatum.Config(base_config())), 9)],
  }
  placement_ok(None, PlaceOrder, trigger_ref(), planted) == False
}

// ================================================================= E31 trigger tokens

test placement_trigger_tokens_must_not_escape() {
  // E31: a trigger input can hold non-ADA assets (owner misconfig or an
  // out-of-band send to the adapter address). The replacement rule bounded
  // ONLY ADA — tokens routed to non-adapter outputs escape allowance-cap
  // application entirely. A placement spending a token-bearing trigger
  // without preserving its tokens in adapter-address outputs must REJECT.
  let tok = AssetKey { policy_id: pool_policy, asset_name: pool_name }
  let trigger_with_tokens =
    mk_input_at(
      adapter_address(),
      from_lovelace(trigger_lovelace) |> add(tok.policy_id, tok.asset_name, 500),
      None,
      2,
    )
  let od = valid_order(swap_qty)
  let tx = Transaction {
    ..placeholder,
    inputs: [
      mk_input_at(vault_address(), from_lovelace(allow_ada), Some(VaultDatum.Allowance(base_allowance())), 0),
      trigger_with_tokens,
    ],
    reference_inputs: [
      mk_input_at(vault_address(), from_lovelace(cfg_ada), Some(VaultDatum.Config(base_config())), 1),
    ],
    outputs: [
      mk_order_output(od, valid_order_value(swap_qty), False),
      mk_output_at(adapter_address(), from_lovelace(trigger_lovelace)),
      mk_output_at(from_verification_key(#"99"), from_asset(tok.policy_id, tok.asset_name, 500)),
    ],
    extra_signatories: [agent],
    validity_range: interval.between(1_000, 2_000),
  }
  placement_ok(None, PlaceOrder, trigger_ref(), tx) == False
}

test placement_trigger_tokens_preserved_in_cycle_accepted() {
  // Positive control: same token-bearing trigger, but the replacement
  // output carries the tokens at the adapter address (tokens stay in the
  // trigger cycle) → accepted. Guards that the E31 fix does not reject
  // legitimate preservation.
  let tok = AssetKey { policy_id: pool_policy, asset_name: pool_name }
  let trigger_with_tokens =
    mk_input_at(
      adapter_address(),
      from_lovelace(trigger_lovelace) |> add(tok.policy_id, tok.asset_name, 500),
      None,
      2,
    )
  let od = valid_order(swap_qty)
  let tx = Transaction {
    ..placeholder,
    inputs: [
      mk_input_at(vault_address(), from_lovelace(allow_ada), Some(VaultDatum.Allowance(base_allowance())), 0),
      trigger_with_tokens,
    ],
    reference_inputs: [
      mk_input_at(vault_address(), from_lovelace(cfg_ada), Some(VaultDatum.Config(base_config())), 1),
    ],
    outputs: [
      mk_order_output(od, valid_order_value(swap_qty), False),
      mk_output_at(
        adapter_address(),
        from_lovelace(trigger_lovelace) |> add(tok.policy_id, tok.asset_name, 500),
      ),
    ],
    extra_signatories: [agent],
    validity_range: interval.between(1_000, 2_000),
  }
  placement_ok(None, PlaceOrder, trigger_ref(), tx)
}

test placement_trigger_multi_asset_tokens_preserved_accepted() {
  // E31 multi-asset: the trigger holds ADA plus TWO distinct token lines.
  // Preservation is per-asset — both must be covered by adapter-address
  // outputs. Guards that the aggregate check handles multi-asset triggers
  // (not just the single-token case).
  let tok_a = AssetKey { policy_id: #"aa11", asset_name: #"bb22" }
  let tok_b = AssetKey { policy_id: #"cc33", asset_name: #"dd44" }
  let trigger_with_tokens =
    mk_input_at(
      adapter_address(),
      from_lovelace(trigger_lovelace)
      |> add(tok_a.policy_id, tok_a.asset_name, 500)
      |> add(tok_b.policy_id, tok_b.asset_name, 300),
      None,
      2,
    )
  let od = valid_order(swap_qty)
  let tx = Transaction {
    ..placeholder,
    inputs: [
      mk_input_at(vault_address(), from_lovelace(allow_ada), Some(VaultDatum.Allowance(base_allowance())), 0),
      trigger_with_tokens,
    ],
    reference_inputs: [
      mk_input_at(vault_address(), from_lovelace(cfg_ada), Some(VaultDatum.Config(base_config())), 1),
    ],
    outputs: [
      mk_order_output(od, valid_order_value(swap_qty), False),
      mk_output_at(
        adapter_address(),
        from_lovelace(trigger_lovelace)
        |> add(tok_a.policy_id, tok_a.asset_name, 500)
        |> add(tok_b.policy_id, tok_b.asset_name, 300),
      ),
    ],
    extra_signatories: [agent],
    validity_range: interval.between(1_000, 2_000),
  }
  placement_ok(None, PlaceOrder, trigger_ref(), tx)
}

test placement_trigger_multi_asset_one_leaked_refused() {
  // E31 DISCRIMINATOR: same two-token trigger, but the replacement keeps
  // only tok_a — tok_b leaks to an unrelated address. A check that only
  // validated the first asset (or a single aggregate) would accept this;
  // the per-asset aggregate must REJECT.
  let tok_a = AssetKey { policy_id: #"aa11", asset_name: #"bb22" }
  let tok_b = AssetKey { policy_id: #"cc33", asset_name: #"dd44" }
  let trigger_with_tokens =
    mk_input_at(
      adapter_address(),
      from_lovelace(trigger_lovelace)
      |> add(tok_a.policy_id, tok_a.asset_name, 500)
      |> add(tok_b.policy_id, tok_b.asset_name, 300),
      None,
      2,
    )
  let od = valid_order(swap_qty)
  let tx = Transaction {
    ..placeholder,
    inputs: [
      mk_input_at(vault_address(), from_lovelace(allow_ada), Some(VaultDatum.Allowance(base_allowance())), 0),
      trigger_with_tokens,
    ],
    reference_inputs: [
      mk_input_at(vault_address(), from_lovelace(cfg_ada), Some(VaultDatum.Config(base_config())), 1),
    ],
    outputs: [
      mk_order_output(od, valid_order_value(swap_qty), False),
      mk_output_at(
        adapter_address(),
        from_lovelace(trigger_lovelace) |> add(tok_a.policy_id, tok_a.asset_name, 500),
      ),
      mk_output_at(from_verification_key(#"99"), from_asset(tok_b.policy_id, tok_b.asset_name, 300)),
    ],
    extra_signatories: [agent],
    validity_range: interval.between(1_000, 2_000),
  }
  placement_ok(None, PlaceOrder, trigger_ref(), tx) == False
}

// ================================================================= canceller (R2, E2)

test placement_wrong_canceller_signature() {
  let od = MOrderDatum {
    ..valid_order(swap_qty),
    canceller: OAMSignature { pub_key_hash: agent },
  }
  run(Some(od)) == False
}

test placement_wrong_canceller_hash() {
  let od = MOrderDatum {
    ..valid_order(swap_qty),
    canceller: OAMWithdrawScript { script_hash: #"99" },
  }
  run(Some(od)) == False
}

// ================================================================= receivers (R3)

test placement_attacker_success_receiver() {
  let od = MOrderDatum {
    ..valid_order(swap_qty),
    success_receiver: from_verification_key(#"99"),
  }
  run(Some(od)) == False
}

test placement_attacker_refund_receiver() {
  let od = MOrderDatum {
    ..valid_order(swap_qty),
    refund_receiver: from_verification_key(#"99"),
  }
  run(Some(od)) == False
}

// ================================================================= step rules (R4, E7)

test placement_stop_loss_refused() {
  let od = MOrderDatum {
    ..valid_order(swap_qty),
    step: StopLoss {
      a_to_b_direction: True,
      swap_amount_option: SAOSpecificAmount { swap_amount: swap_qty },
      stop_loss_receive: 1,
    },
  }
  run(Some(od)) == False
}

test placement_not_killable_refused() {
  let od = MOrderDatum {
    ..valid_order(swap_qty),
    step: SwapExactIn {
      a_to_b_direction: True,
      swap_amount_option: SAOSpecificAmount { swap_amount: swap_qty },
      minimum_receive: 1,
      killable: False,
    },
  }
  run(Some(od)) == False
}

// ================================================================= pool allowlist (R5, E3)

test placement_pool_not_allowed() {
  let od = MOrderDatum {
    ..valid_order(swap_qty),
    lp_asset: MAsset { policy_id: #"ff00", asset_name: #"01" },
  }
  run(Some(od)) == False
}

// ================================================================= fee bounds (R6, E5)

test placement_fee_over_cap() {
  let od = MOrderDatum { ..valid_order(swap_qty), max_batcher_fee: 5_000_000 }
  run(Some(od)) == False
}

test placement_fee_zero_refused() {
  let od = MOrderDatum { ..valid_order(swap_qty), max_batcher_fee: 0 }
  run(Some(od)) == False
}

// ================================================================= expiry (R7, E6)

test placement_no_expiry_refused() {
  let od = MOrderDatum { ..valid_order(swap_qty), expiry_setting_opt: None }
  run(Some(od)) == False
}

test placement_expiry_too_far() {
  let od = MOrderDatum { ..valid_order(swap_qty), expiry_setting_opt: Some((999_999_999, 500_000)) }
  run(Some(od)) == False
}

test placement_tip_too_big() {
  let od = MOrderDatum { ..valid_order(swap_qty), expiry_setting_opt: Some((1_500, 9_999_999)) }
  run(Some(od)) == False
}

// ================================================================= value shape (R8)

test placement_extra_token_refused() {
  let v = from_lovelace(cover_ada) |> add(pool_policy, pool_name, swap_qty) |> add(#"ff00", #"01", 7)
  run_with(valid_order(swap_qty), v) == False
}

test placement_amount_mismatch() {
  // order says 500, value carries 400
  run_with(valid_order(swap_qty), valid_order_value(400)) == False
}

test placement_ada_below_batcher_fee() {
  let v = from_lovelace(1_000_000) |> add(pool_policy, pool_name, swap_qty)
  run_with(valid_order(swap_qty), v) == False
}

test placement_sao_all_accepts_any_positive_qty() {
  let od = MOrderDatum {
    ..valid_order(swap_qty),
    step: SwapExactIn {
      a_to_b_direction: True,
      swap_amount_option: SAOSpecificAmount { swap_amount: swap_qty },
      minimum_receive: 1,
      killable: True,
    },
  }
  // SAOAll variant: rebuild the step with SAOAll and a matching value
  let od_all = MOrderDatum {
    ..od,
    step: SwapExactIn {
      a_to_b_direction: True,
      swap_amount_option: SAOAll { deducted_amount: 0 },
      minimum_receive: 1,
      killable: True,
    },
  }
  run_with(od_all, valid_order_value(777))
}

test placement_order_with_reference_script_refused() {
  let cfg = Some(base_config())
  let allow = Some(base_allowance())
  let od = valid_order(swap_qty)
  let tx = scenario_tx(Some(od), None, True, cfg, allow, False, True)
  placement_ok(None, PlaceOrder, trigger_ref(), tx) == False
}

// ================================================================= structure

test placement_no_orders_refused() {
  let value = None
  let replacement = True
  let cfg = Some(base_config())
  let allow = Some(base_allowance())
  let withdrawal = False
  let ref_script = False
  placement_ok(None, PlaceOrder, trigger_ref(), scenario_tx(None, value, replacement, cfg, allow, withdrawal, ref_script)) == False
}

test placement_trigger_not_replaced() {
  let value = None
  let replacement = False
  let cfg = Some(base_config())
  let allow = Some(base_allowance())
  let withdrawal = False
  let ref_script = False
  placement_ok(None, PlaceOrder, trigger_ref(), scenario_tx(Some(valid_order(swap_qty)), value, replacement, cfg, allow, withdrawal, ref_script)) == False
}

test placement_trigger_partial_replacement_refused() {
  // ADA replacement THRESHOLD: the adapter-address replacement must carry AT
  // LEAST the trigger's lovelace — a partial replacement (1.0 ADA against a
  // 1.5 ADA trigger, remainder routed elsewhere) must refuse. Mutation-
  // proven 0.3.15: flips when trigger_replaced's ADA comparison is weakened
  // (placement_trigger_not_replaced has NO adapter output, so it cannot
  // distinguish the threshold from "any adapter output").
  let od = valid_order(swap_qty)
  let tx = Transaction {
    ..placeholder,
    inputs: [
      mk_input_at(vault_address(), from_lovelace(allow_ada), Some(VaultDatum.Allowance(base_allowance())), 0),
      mk_input_at(adapter_address(), from_lovelace(trigger_lovelace), None, 2),
    ],
    reference_inputs: [
      mk_input_at(vault_address(), from_lovelace(cfg_ada), Some(VaultDatum.Config(base_config())), 1),
    ],
    outputs: [
      mk_order_output(od, valid_order_value(swap_qty), False),
      mk_output_at(adapter_address(), from_lovelace(1_000_000)),
      mk_output_at(from_verification_key(#"99"), from_lovelace(trigger_lovelace - 1_000_000)),
    ],
    extra_signatories: [agent],
    validity_range: interval.between(1_000, 2_000),
  }
  placement_ok(None, PlaceOrder, trigger_ref(), tx) == False
}

test placement_trigger_at_non_script_address_refused() {
  // The trigger must live at the ADAPTER's script address — trigger_with_hash
  // re-checks the payment credential even though the ledger only runs this
  // validator for script inputs. A key-hash-addressed "trigger" → refuse.
  // Mutation-proven 0.3.17: accepting non-script credentials flips it red.
  let od = valid_order(swap_qty)
  let tx = Transaction {
    ..placeholder,
    inputs: [
      mk_input_at(vault_address(), from_lovelace(allow_ada), Some(VaultDatum.Allowance(base_allowance())), 0),
      mk_input_at(from_verification_key(#"99"), from_lovelace(trigger_lovelace), None, 2),
    ],
    reference_inputs: [
      mk_input_at(vault_address(), from_lovelace(cfg_ada), Some(VaultDatum.Config(base_config())), 1),
    ],
    outputs: [
      mk_order_output(od, valid_order_value(swap_qty), False),
      mk_output_at(adapter_address(), from_lovelace(trigger_lovelace)),
    ],
    extra_signatories: [agent],
    validity_range: interval.between(1_000, 2_000),
  }
  placement_ok(None, PlaceOrder, trigger_ref(), tx) == False
}

test placement_trigger_reference_mismatch_refused() {
  // The ledger-provided output reference must POINT AT an actual tx input.
  // Trigger sits at idx 5 while the reference says idx 2 → refuse.
  let od = valid_order(swap_qty)
  let tx = Transaction {
    ..placeholder,
    inputs: [
      mk_input_at(vault_address(), from_lovelace(allow_ada), Some(VaultDatum.Allowance(base_allowance())), 0),
      mk_input_at(adapter_address(), from_lovelace(trigger_lovelace), None, 5),
    ],
    reference_inputs: [
      mk_input_at(vault_address(), from_lovelace(cfg_ada), Some(VaultDatum.Config(base_config())), 1),
    ],
    outputs: [
      mk_order_output(od, valid_order_value(swap_qty), False),
      mk_output_at(adapter_address(), from_lovelace(trigger_lovelace)),
    ],
    extra_signatories: [agent],
    validity_range: interval.between(1_000, 2_000),
  }
  placement_ok(None, PlaceOrder, trigger_ref(), tx) == False
}

test placement_with_withdrawal_refused() {
  let value = None
  let replacement = True
  let cfg = Some(base_config())
  let allow = Some(base_allowance())
  let withdrawal = True
  let ref_script = False
  placement_ok(None, PlaceOrder, trigger_ref(), scenario_tx(Some(valid_order(swap_qty)), value, replacement, cfg, allow, withdrawal, ref_script)) == False
}

test placement_two_allowance_inputs_refused() {
  // Exactly ONE input may carry an Allowance datum (mirrors the vault rule;
  // a second allowance would let a tx anchor on the wrong accounting).
  // Mutation-proven 0.3.16: accepting `[single, ..rest]` in single_allowance
  // flips this test red (before it, the adapter-side multiplicity rule was
  // untested).
  let od = valid_order(swap_qty)
  let tx = Transaction {
    ..placeholder,
    inputs: [
      mk_input_at(vault_address(), from_lovelace(allow_ada), Some(VaultDatum.Allowance(base_allowance())), 0),
      mk_input_at(adapter_address(), from_lovelace(trigger_lovelace), None, 2),
      mk_input_at(vault_address(), from_lovelace(allow_ada), Some(VaultDatum.Allowance(base_allowance())), 3),
    ],
    reference_inputs: [
      mk_input_at(vault_address(), from_lovelace(cfg_ada), Some(VaultDatum.Config(base_config())), 1),
    ],
    outputs: [
      mk_order_output(od, valid_order_value(swap_qty), False),
      mk_output_at(adapter_address(), from_lovelace(trigger_lovelace)),
    ],
    extra_signatories: [agent],
    validity_range: interval.between(1_000, 2_000),
  }
  placement_ok(None, PlaceOrder, trigger_ref(), tx) == False
}

test placement_no_config_refused() {
  let value = None
  let replacement = True
  let cfg = None
  let allow = Some(base_allowance())
  let withdrawal = False
  let ref_script = False
  placement_ok(None, PlaceOrder, trigger_ref(), scenario_tx(Some(valid_order(swap_qty)), value, replacement, cfg, allow, withdrawal, ref_script)) == False
}

test placement_no_allowance_refused() {
  let value = None
  let replacement = True
  let cfg = Some(base_config())
  let allow = None
  let withdrawal = False
  let ref_script = False
  placement_ok(None, PlaceOrder, trigger_ref(), scenario_tx(Some(valid_order(swap_qty)), value, replacement, cfg, allow, withdrawal, ref_script)) == False
}

test placement_grant_empty_steps_refused() {
  // A grant with an EMPTY steps allowlist authorizes nothing: the SwapExactIn
  // step rule requires list.has(grant.steps, 0) — empty → refuse.
  let allow =
    AllowanceDatum {
      ..base_allowance(),
      grants: [AdapterGrant { ..base_grant(), steps: [] }],
    }
  let value = None
  let replacement = True
  let cfg = Some(base_config())
  let withdrawal = False
  let ref_script = False
  placement_ok(None, PlaceOrder, trigger_ref(), scenario_tx(Some(valid_order(swap_qty)), value, replacement, cfg, Some(allow), withdrawal, ref_script)) == False
}

test placement_grant_for_wrong_adapter_refused() {
  let allow =
    AllowanceDatum {
      ..base_allowance(),
      grants: [AdapterGrant { ..base_grant(), adapter_script: #"99" }],
    }
  let value = None
  let replacement = True
  let cfg = Some(base_config())
  let withdrawal = False
  let ref_script = False
  placement_ok(None, PlaceOrder, trigger_ref(), scenario_tx(Some(valid_order(swap_qty)), value, replacement, cfg, Some(allow), withdrawal, ref_script)) == False
}

test placement_malformed_order_datum_crashes() fail {
  // A foreign datum at the order address (Config-shaped) must crash the
  // typed decode → on-chain that is a rejection (deny-by-default). The `fail`
  // modifier marks a test whose body is EXPECTED to crash.
  let cfg = Some(base_config())
  let allow = Some(base_allowance())
  let tx = Transaction {
    ..scenario_tx(None, None, True, cfg, allow, False, False),
    outputs: [
      Output {
        address: from_script(order_hash),
        value: valid_order_value(swap_qty),
        datum: InlineDatum(to_data(VaultDatum.Config(base_config()))),
        reference_script: None,
      },
      mk_output_at(adapter_address(), from_lovelace(trigger_lovelace)),
    ],
  }
  placement_ok(None, PlaceOrder, trigger_ref(), tx)
}

test placement_wrong_redeemer_datum_refused() {
  // trigger UTxO carrying a datum → refuse (triggers are datum-less)
  let value = None
  let replacement = True
  let cfg = Some(base_config())
  let allow = Some(base_allowance())
  let withdrawal = False
  let ref_script = False
  let tx = scenario_tx(Some(valid_order(swap_qty)), value, replacement, cfg, allow, withdrawal, ref_script)
  // pass Some datum instead of None
  let some_data: Option<Data> = Some(to_data(VaultDatum.Config(base_config())))
  placement_ok(some_data, PlaceOrder, trigger_ref(), tx) == False
}