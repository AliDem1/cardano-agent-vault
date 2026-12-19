/// Pure validation logic for the vault core validator.
///
/// `validators/vault.ak` is a thin shell; every rule lives here as a pure,
/// testable function. Deny-by-default: unknown datum shapes fail to decode
/// (crash = reject), missing data = reject, foreign inputs = reject.
///
/// Design contract: SPEC.md §18. Threat register: docs/THREAT_MODEL.md.

use aiken/builtin.{unconstr_fields, unconstr_index}
use aiken/collection/list
use aiken/interval.{Finite}
use cardano/address.{Script, from_script}
use cardano/assets.{AssetName, PolicyId, Assets, flatten, is_zero, zero}
use cardano/transaction.{InlineDatum, Input, Output, OutputReference, Transaction}

use types.{
  AdapterGrant, AdapterRef, Allowance, AllowanceDatum, AssetCap, AssetKey, Config, ConfigDatum,
  OwnerAction, OwnerManage, Revoke, SetPaused, Sweep, UpdateConfig, VaultDatum, VaultRedeemer,
  AgentSpend, CoSignedSpend,
}

// ==================================================================== entry

pub fn vault_spend(datum: Option<VaultDatum>, r: VaultRedeemer, tx: Transaction) -> Bool {
  when config_of(tx) is {
    None -> False
    Some(cfg) ->
      when r is {
        AgentSpend -> agent_path(datum, cfg, tx, False)
        CoSignedSpend -> agent_path(datum, cfg, tx, True)
        OwnerManage { action } -> owner_path(action, cfg, tx)
      }
  }
}

// ==================================================================== guards

/// VaultDatum.Allowance = constr alternative 1 with a single field. The guard
/// runs BEFORE any typed decode so foreign datums riding in the same tx
/// (e.g. Minswap OrderDatums on outputs) are skipped, never mis-decoded.
/// Pinned by the `datum_constr_indices` test.
pub fn is_allowance_datum(d: Data) -> Bool {
  unconstr_index(d) == 1 && list.length(unconstr_fields(d)) == 1
}

pub fn is_config_datum(d: Data) -> Bool {
  unconstr_index(d) == 0 && list.length(unconstr_fields(d)) == 1
}

fn decode_vault_datum(d: Data) -> VaultDatum {
  expect vd: VaultDatum = d
  vd
}

pub fn decode_as_config(d: Data) -> Option<ConfigDatum> {
  when decode_vault_datum(d) is {
    Config(c) -> Some(c)
    _ -> None
  }
}

pub fn decode_as_allowance(d: Data) -> Option<AllowanceDatum> {
  when decode_vault_datum(d) is {
    Allowance(a) -> Some(a)
    _ -> None
  }
}

fn allowance_eq(o: Option<AllowanceDatum>, a: AllowanceDatum) -> Bool {
  when o is {
    Some(x) -> x == a
    None -> False
  }
}

fn option_is_some(o: Option<a>) -> Bool {
  when o is {
    Some(_) -> True
    None -> False
  }
}

// ==================================================================== config

/// Every vault tx carries exactly one reference input: the current Config
/// UTxO (inline datum). Uniform across all paths; simple to audit.
/// Returns the reference WITH its ledger identity (tx_id, output_index) —
/// the pin source for E30 config authentication.
pub fn config_input_of(tx: Transaction) -> Option<(OutputReference, ConfigDatum)> {
  when tx.reference_inputs is {
    [single] ->
      when single.output.datum is {
        InlineDatum(d) ->
          if is_config_datum(d) {
            when decode_as_config(d) is {
              Some(c) -> Some((single.output_reference, c))
              None -> None
            }
          } else {
            None
          }
        _ -> None
      }
    _ -> None
  }
}

pub fn config_of(tx: Transaction) -> Option<ConfigDatum> {
  when config_input_of(tx) is {
    Some((_, c)) -> Some(c)
    None -> None
  }
}

/// E30: the referenced config must BE the UTxO pinned in the allowance.
/// A planted look-alike (free to create at any address — E23's fact) with
/// different content or a copied datum at a different identity grants
/// nothing: the identity is unforgeable (tx ids are hash preimages).
pub fn config_pinned_ok(a: AllowanceDatum, tx: Transaction) -> Bool {
  let (pin_tid, pin_idx) = a.config_ref
  when config_input_of(tx) is {
    Some((r, _)) -> r.transaction_id == pin_tid && r.output_index == pin_idx
    None -> False
  }
}

fn config_valid(c: ConfigDatum) -> Bool {
  list.length(c.owners) >= 1 &&
  c.threshold >= 1 &&
  c.threshold <= list.length(c.owners) &&
  all_distinct(c.owners)
}

fn all_distinct(xs: List<ByteArray>) -> Bool {
  when xs is {
    [] -> True
    [x, ..rest] -> !list.has(rest, x) && all_distinct(rest)
  }
}

fn has_config_output(tx: Transaction, cfg: ConfigDatum) -> Bool {
  list.any(tx.outputs, fn(o) { output_carries_config(o, cfg) })
}

fn output_carries_config(o: Output, cfg: ConfigDatum) -> Bool {
  when o.datum is {
    InlineDatum(d) -> config_matches(d, cfg)
    _ -> False
  }
}

fn config_matches(d: Data, cfg: ConfigDatum) -> Bool {
  if is_config_datum(d) {
    when decode_as_config(d) is {
      Some(c) -> c == cfg
      None -> False
    }
  } else {
    False
  }
}

// ==================================================================== sigs

fn owners_signed(owners: List<ByteArray>, signatories: List<ByteArray>) -> Int {
  list.length(list.filter(owners, fn(o) { list.has(signatories, o) }))
}

// ==================================================================== window

/// The tx validity range must be finitely bounded inside [start, end).
/// (Plutus V3 validity ranges are semi-open, open above; the ledger enforces
/// inclusion inside the range, so subset => execution inside the window.)
fn validity_within(start: Int, end: Int, tx: Transaction) -> Bool {
  let lo_ok =
    when tx.validity_range.lower_bound.bound_type is {
      Finite(n) -> n >= start
      _ -> False
    }
  let hi_ok =
    when tx.validity_range.upper_bound.bound_type is {
      Finite(n) -> n <= end
      _ -> False
    }
  start < end && lo_ok && hi_ok
}

// ==================================================================== tx shape

/// Slice-1 rule: no withdrawals at all (order placement is triggered by
/// spending an adapter trigger UTxO, not by withdraw-zero — see SPEC §6.3
/// and docs/VERIFIED_API_FACTS.md). Withdrawal rules return in Slice 2
/// (order cancellation).
pub fn no_forbidden_actions(tx: Transaction) -> Bool {
  let certs = list.length(tx.certificates) == 0
  let props = list.length(tx.proposal_procedures) == 0
  let votes =
    when tx.votes is {
      [] -> True
      _ -> False
    }
  let donation =
    when tx.treasury_donation is {
      None -> True
      _ -> False
    }
  let wdrs =
    when tx.withdrawals is {
      [] -> True
      _ -> False
    }
  let mint = is_zero(tx.mint)
  certs && props && votes && donation && wdrs && mint
}

// ==================================================================== adapters

pub fn find_adapter_ref(h: ByteArray, cfg: ConfigDatum) -> Option<AdapterRef> {
  list.find_map(cfg.adapters, fn(ar) {
    if ar.adapter_script == h { Some(ar) } else { None }
  })
}

fn find_adapter_ref_by_order(h: ByteArray, cfg: ConfigDatum) -> Option<AdapterRef> {
  list.find_map(cfg.adapters, fn(ar) {
    if ar.order_script == h { Some(ar) } else { None }
  })
}

fn adapter_pinned(h: ByteArray, cfg: ConfigDatum) -> Bool {
  option_is_some(find_adapter_ref(h, cfg))
}

fn grant_for(a: AllowanceDatum, adapter_hash: ByteArray) -> Option<AdapterGrant> {
  list.find_map(a.grants, fn(g) {
    if g.adapter_script == adapter_hash { Some(g) } else { None }
  })
}

fn ref_of_output(o: Output, cfg: ConfigDatum) -> Option<AdapterRef> {
  when o.address.payment_credential is {
    Script(h) -> find_adapter_ref_by_order(h, cfg)
    _ -> None
  }
}

fn pinned_order_outputs(tx: Transaction, cfg: ConfigDatum) -> List<Output> {
  list.filter(tx.outputs, fn(o) { option_is_some(ref_of_output(o, cfg)) })
}

fn trigger_input_present(tx: Transaction, cfg: ConfigDatum) -> Bool {
  list.any(tx.inputs, fn(i) {
    when i.output.address.payment_credential is {
      Script(h) -> adapter_pinned(h, cfg)
      _ -> False
    }
  })
}

/// Order outputs exist  <=>  an adapter trigger UTxO was spent in this tx.
/// The ledger guarantees the adapter validator ran on the trigger; the
/// adapter independently validates every order datum (SPEC §6.3).
fn orders_ok(a: AllowanceDatum, cfg: ConfigDatum, tx: Transaction) -> Bool {
  let order_outs = pinned_order_outputs(tx, cfg)
  let n = list.length(order_outs)
  let has_trigger = trigger_input_present(tx, cfg)
  let equiv = (n > 0) == has_trigger
  let grants_ok = all_orders_granted(order_outs, a, cfg)
  equiv && grants_ok
}

fn all_orders_granted(outs: List<Output>, a: AllowanceDatum, cfg: ConfigDatum) -> Bool {
  when outs is {
    [] -> True
    [o, ..rest] ->
      when ref_of_output(o, cfg) is {
        Some(ar) -> option_is_some(grant_for(a, ar.adapter_script)) && all_orders_granted(rest, a, cfg)
        None -> False
      }
  }
}

// ==================================================================== inputs

pub fn is_allowance_input(i: Input) -> Bool {
  when i.output.datum is {
    InlineDatum(d) -> is_allowance_datum(d)
    _ -> False
  }
}

fn vault_inputs_ok(tx: Transaction, a: AllowanceDatum, cfg: ConfigDatum) -> Bool {
  let allowance_inputs = list.filter(tx.inputs, fn(i) { is_allowance_input(i) })
  let one = list.length(allowance_inputs) == 1
  let matches =
    when list.head(allowance_inputs) is {
      Some(i) ->
        when i.output.datum is {
          InlineDatum(d) -> allowance_eq(decode_as_allowance(d), a)
          _ -> False
        }
      None -> False
    }
  let others = list.filter(tx.inputs, fn(i) { !is_allowance_input(i) })
  let others_triggers = all_triggers(others, cfg)
  one && matches && others_triggers
}

fn all_triggers(inputs: List<Input>, cfg: ConfigDatum) -> Bool {
  when inputs is {
    [] -> True
    [i, ..rest] ->
      when i.output.address.payment_credential is {
        Script(h) -> adapter_pinned(h, cfg) && all_triggers(rest, cfg)
        _ -> False
      }
  }
}

// ==================================================================== accounting

/// Continuation quantities must exist in the input and never exceed them
/// (no value creation inside the accounting).
fn no_creation(
  cont_flat: List<(PolicyId, AssetName, Int)>,
  in_flat: List<(PolicyId, AssetName, Int)>,
) -> Bool {
  when cont_flat is {
    [] -> True
    [(p, n, qc), ..rest] -> qc > 0 && qc <= qty_flat(in_flat, p, n) && no_creation(rest, in_flat)
  }
}

fn qty_flat(flat: List<(PolicyId, AssetName, Int)>, p: PolicyId, n: AssetName) -> Int {
  when flat is {
    [] -> 0
    [(pp, nn, q), ..rest] ->
      if pp == p && nn == n { q + qty_flat(rest, p, n) } else { qty_flat(rest, p, n) }
  }
}

/// spent delta per asset = input qty − continuation qty.
fn deltas_of(
  in_flat: List<(PolicyId, AssetName, Int)>,
  cont_flat: List<(PolicyId, AssetName, Int)>,
) -> List<AssetCap> {
  when in_flat is {
    [] -> []
    [(p, n, qi), ..rest] -> {
      let delta = qi - qty_flat(cont_flat, p, n)
      if delta == 0 {
        deltas_of(rest, cont_flat)
      } else {
        [AssetCap { key: AssetKey { policy_id: p, asset_name: n }, cap: delta }, ..deltas_of(rest, cont_flat)]
      }
    }
  }
}

fn spent_deltas(in_value: Assets, cont_value: Assets) -> Option<List<AssetCap>> {
  let in_flat = flatten(in_value)
  let cont_flat = flatten(cont_value)
  if no_creation(cont_flat, in_flat) {
    Some(deltas_of(in_flat, cont_flat))
  } else {
    None
  }
}

fn add_cap(caps: List<AssetCap>, key: AssetKey, amt: Int) -> List<AssetCap> {
  when caps is {
    [] -> [AssetCap { key, cap: amt }]
    [c, ..rest] ->
      if c.key == key {
        [AssetCap { key, cap: c.cap + amt }, ..rest]
      } else {
        [c, ..add_cap(rest, key, amt)]
      }
  }
}

/// Merged window_spent = old + delta (per asset; deltas keys are unique).
fn merge_caps(old: List<AssetCap>, delta: List<AssetCap>, acc: List<AssetCap>) -> List<AssetCap> {
  when delta is {
    [] -> acc
    [d, ..rest] -> merge_caps(old, rest, add_cap(acc, d.key, d.cap))
  }
}

fn expected_allowance(a: AllowanceDatum, deltas: List<AssetCap>) -> AllowanceDatum {
  AllowanceDatum {
    agent: a.agent,
    vault_script: a.vault_script,
    tx_caps: a.tx_caps,
    window_cap: a.window_cap,
    window_start: a.window_start,
    window_end: a.window_end,
    window_spent: merge_caps(a.window_spent, deltas, a.window_spent),
    max_fee: a.max_fee,
    grants: a.grants,
    config_ref: a.config_ref,
  }
}

fn tx_caps_ok(a: AllowanceDatum, deltas: List<AssetCap>) -> Bool {
  when deltas is {
    [] -> True
    [d, ..rest] ->
      when cap_of(a.tx_caps, d.key) is {
        Some(c) -> d.cap <= c && tx_caps_ok(a, rest)
        None -> False
      }
  }
}

fn window_caps_ok(a: AllowanceDatum, deltas: List<AssetCap>) -> Bool {
  when deltas is {
    [] -> True
    [d, ..rest] -> {
      let already = qty_of_caps(a.window_spent, d.key)
      when cap_of(a.window_cap, d.key) is {
        Some(w) -> already + d.cap <= w && window_caps_ok(a, rest)
        None -> False
      }
    }
  }
}

/// Grant-time invariant, re-checked at spend: every tx cap is covered by a
/// window cap (deny-by-default on missing coverage).
fn invariant_ok(a: AllowanceDatum) -> Bool {
  invariant_on_caps(a.tx_caps, a.window_cap)
}

fn invariant_on_caps(tx_caps: List<AssetCap>, window_caps: List<AssetCap>) -> Bool {
  when tx_caps is {
    [] -> True
    [tc, ..rest] -> window_cap_covers(tc, window_caps) && invariant_on_caps(rest, window_caps)
  }
}

fn window_cap_covers(tc: AssetCap, wcaps: List<AssetCap>) -> Bool {
  when cap_of(wcaps, tc.key) is {
    Some(w) -> tc.cap <= w
    None -> False
  }
}

fn cap_of(caps: List<AssetCap>, key: AssetKey) -> Option<Int> {
  list.find_map(caps, fn(c) { if c.key == key { Some(c.cap) } else { None } })
}

fn qty_of_caps(caps: List<AssetCap>, key: AssetKey) -> Int {
  when caps is {
    [] -> 0
    [c, ..rest] -> if c.key == key { c.cap + qty_of_caps(rest, key) } else { qty_of_caps(rest, key) }
  }
}

fn allowance_value(tx: Transaction) -> Assets {
  when list.head(list.filter(tx.inputs, fn(i) { is_allowance_input(i) })) is {
    Some(i) -> i.output.value
    None -> zero
  }
}

// ==================================================================== paths

fn agent_path(datum: Option<VaultDatum>, cfg: ConfigDatum, tx: Transaction, cosigned: Bool) -> Bool {
  when datum is {
    // E30: authenticate the config against the allowance's pin BEFORE any
    // rule reads it (closes the planted-config pause bypass).
    Some(Allowance(a)) -> config_pinned_ok(a, tx) && agent_checks(a, cfg, tx, cosigned)
    _ -> False
  }
}

fn agent_checks(a: AllowanceDatum, cfg: ConfigDatum, tx: Transaction, cosigned: Bool) -> Bool {
  let agent_signed = list.has(tx.extra_signatories, a.agent)
  let owners_ok =
    if cosigned {
      owners_signed(cfg.owners, tx.extra_signatories) >= cfg.threshold
    } else {
      True
    }
  let not_paused = !cfg.paused
  let window_ok = validity_within(a.window_start, a.window_end, tx)
  let inputs_ok = vault_inputs_ok(tx, a, cfg)
  let clean_tx = no_forbidden_actions(tx)
  // Slice-1 rule: the co-signed path refuses script/order destinations
  // (treasury-funded orders arrive in Slice 2 / PV-202).
  let orders =
    if cosigned {
      list.length(pinned_order_outputs(tx, cfg)) == 0
    } else {
      orders_ok(a, cfg, tx)
    }
  let accounting = accounting_ok(a, tx, cosigned)
  agent_signed && owners_ok && not_paused && window_ok && inputs_ok && clean_tx && orders && accounting
}

fn accounting_ok(a: AllowanceDatum, tx: Transaction, cosigned: Bool) -> Bool {
  let conts = continuation_outputs(tx)
  let single = list.length(conts) == 1
  if !single {
    False
  } else {
    when list.head(conts) is {
      Some(cont) -> cont_ok(a, tx, cont, cosigned)
      None -> False
    }
  }
}

fn cont_ok(a: AllowanceDatum, tx: Transaction, cont: Output, cosigned: Bool) -> Bool {
  let at_vault = cont.address == from_script(a.vault_script)
  let deltas_opt = spent_deltas(allowance_value(tx), cont.value)
  let inner =
    when deltas_opt is {
      Some(deltas) -> {
        let expected = expected_allowance(a, deltas)
        let cont_datum_ok =
          when cont.datum is {
            InlineDatum(d) -> allowance_eq(decode_as_allowance(d), expected)
            _ -> False
          }
        let fee_ok = tx.fee <= a.max_fee
        let caps_ok =
          if cosigned {
            invariant_ok(a)
          } else {
            invariant_ok(a) && tx_caps_ok(a, deltas) && window_caps_ok(a, deltas)
          }
        cont_datum_ok && fee_ok && caps_ok
      }
      None -> False
    }
  at_vault && inner
}

fn continuation_outputs(tx: Transaction) -> List<Output> {
  list.filter(tx.outputs, fn(o) {
    when o.datum is {
      InlineDatum(d) -> is_allowance_datum(d)
      _ -> False
    }
  })
}

/// E30: owner authority is anchored to an allowance INPUT — the config must
/// be the one THAT allowance pins, so a planted config can never mint owner
/// authority. Exactly one allowance input per owner tx (mirrors the agent
/// path's single-allowance rule); datum-less treasury inputs ride along in
/// the same tx (their validator runs see the same anchor). A tx with no
/// allowance anchor has no authenticated config and is refused (fail closed:
/// treasury-only sweeps wait for the beacon/token design, threat E30).
fn owner_path(action: OwnerAction, cfg: ConfigDatum, tx: Transaction) -> Bool {
  let anchors =
    list.filter(tx.inputs, fn(i) {
      when i.output.datum is {
        InlineDatum(d) -> is_allowance_datum(d)
        _ -> False
      }
    })
  when anchors is {
    [single] ->
      when single.output.datum is {
        InlineDatum(d) ->
          when decode_as_allowance(d) is {
            Some(a) ->
              config_pinned_ok(a, tx) &&
              owners_signed(cfg.owners, tx.extra_signatories) >= cfg.threshold &&
              owner_action_ok(action, cfg, tx)
            None -> False
          }
        _ -> False
      }
    _ -> False
  }
}

fn owner_action_ok(action: OwnerAction, cfg: ConfigDatum, tx: Transaction) -> Bool {
  when action is {
    Sweep -> True
    UpdateConfig { config } -> config_valid(config) && has_config_output(tx, config)
    SetPaused { paused } -> {
      let new_cfg =
        ConfigDatum { owners: cfg.owners, threshold: cfg.threshold, adapters: cfg.adapters, paused }
      config_valid(new_cfg) && has_config_output(tx, new_cfg)
    }
    Revoke -> revoke_ok(tx)
  }
}

fn revoke_ok(tx: Transaction) -> Bool {
  let single_input = list.length(tx.inputs) == 1
  let no_cont = list.length(continuation_outputs(tx)) == 0
  single_input && no_cont
}