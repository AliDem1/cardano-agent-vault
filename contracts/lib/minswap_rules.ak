/// Minswap V2 adapter — pure validation rules (the adapter's brain).
///
/// `validators/minswap_adapter.ak` is a thin shell over `placement_ok`.
/// Every rule here implements SPEC.md §6.3 / the verified Gendo-spike rule
/// set (RESEARCH.md §10). Deny-by-default: any missing data, foreign shape,
/// or failed check rejects the whole transaction.
///
/// Slice-1 scope: PLACE-ONLY orders (triggered by spending an adapter
/// trigger UTxO). Cancellation arrives in Slice 2 (PV-201) via the
/// withdraw handler.

use aiken/collection/list
use aiken/interval.{Finite}
use cardano/address.{Address, Script, from_script}
use cardano/assets.{
  AssetName, PolicyId, ada_asset_name, ada_policy_id, flatten, lovelace_of,
}
use cardano/transaction.{InlineDatum, Input, Output, OutputReference, Transaction, find_input}
use types.{AdapterGrant, AllowanceDatum}
use vault_logic.{
  config_of, config_pinned_ok, decode_as_allowance, find_adapter_ref, is_allowance_datum,
  no_forbidden_actions,
}

use minswap_types.{
  AdapterRedeemer, MAsset, MOrderDatum, MOrderStep, OAMWithdrawScript,
  SAOAll, SAOSpecificAmount, SwapExactIn,
}

// ================================================================= entry

pub fn placement_ok(
  datum: Option<Data>,
  // Slice-1: `AdapterRedeemer` has exactly one variant (PlaceOrder), so the
  // static type IS the redeemer guard — Aiken's generated deserializer
  // rejects any non-PlaceOrder redeemer before this function is reached.
  // Slice-2 (PV-201) adds Cancellation: the new variant makes every match
  // non-exhaustive, so the compiler will force explicit handling here.
  _redeemer: AdapterRedeemer,
  input: OutputReference,
  tx: Transaction,
) -> Bool {
  let trigger_has_no_datum =
    when datum is {
      None -> True
      _ -> False
    }
  trigger_has_no_datum && trigger_checks(input, tx)
}

// ================================================================= orchestration

fn trigger_checks(input: OutputReference, tx: Transaction) -> Bool {
  when trigger_with_hash(tx, input) is {
    None -> False
    Some((trigger, our_hash)) ->
      when config_of(tx) is {
        None -> False
        Some(cfg) ->
          when find_adapter_ref(our_hash, cfg) is {
            None -> False
            Some(ar) ->
              when single_allowance(tx) is {
                None -> False
                // E30: authenticate the referenced config against the
                // allowance's pin (defense in depth — the vault side checks
                // too, but every config reader authenticates).
                Some(a) ->
                  if config_pinned_ok(a, tx) {
                    when find_grant(a, our_hash) is {
                      None -> False
                      Some(grant) -> {
                        let vault_addr = from_script(a.vault_script)
                        let orders = outputs_at_script(tx, ar.order_script)
                        let orders_valid = all_orders_valid(orders, grant, our_hash, vault_addr, tx)
                        let trigger_ok = trigger_replaced(tx, trigger, our_hash)
                        let clean = no_forbidden_actions(tx)
                        orders_valid && trigger_ok && clean
                      }
                    }
                  } else {
                    False
                  }
              }
          }
      }
  }
}

/// The spent trigger input, located by the ledger-provided output reference.
/// Our own script hash comes FROM the trigger's address credential — the
/// ledger only runs this validator for inputs at the adapter's address, so
/// there is no self-reference problem.
fn trigger_with_hash(tx: Transaction, input: OutputReference) -> Option<(Input, ByteArray)> {
  when find_input(tx.inputs, input) is {
    Some(i) ->
      when i.output.address.payment_credential is {
        Script(h) -> Some((i, h))
        _ -> None
      }
    None -> None
  }
}

/// Exactly one input carrying an Allowance datum (mirrors the vault's rule).
fn single_allowance(tx: Transaction) -> Option<AllowanceDatum> {
  let matches = list.filter(tx.inputs, fn(i) {
    when i.output.datum is {
      InlineDatum(d) -> is_allowance_datum(d)
      _ -> False
    }
  })
  when matches is {
    [single] ->
      when single.output.datum is {
        InlineDatum(d) -> decode_as_allowance(d)
        _ -> None
      }
    _ -> None
  }
}

fn find_grant(a: AllowanceDatum, adapter_hash: ByteArray) -> Option<AdapterGrant> {
  list.find_map(a.grants, fn(g) {
    if g.adapter_script == adapter_hash { Some(g) } else { None }
  })
}

fn outputs_at_script(tx: Transaction, script_hash: ByteArray) -> List<Output> {
  list.filter(tx.outputs, fn(o) {
    when o.address.payment_credential is {
      Script(h) -> h == script_hash
      _ -> False
    }
  })
}

/// At least one order output, every one valid. An empty list REJECTS
/// (a trigger spent without orders is pointless and suspicious).
/// NOTE: the ≥1 requirement lives ONLY at this level — the recursion below
/// must accept an empty tail (a base-case bug here once made every happy
/// path fail; the explicit `placement_no_orders_refused` test guards it).
fn all_orders_valid(
  orders: List<Output>,
  grant: AdapterGrant,
  our_hash: ByteArray,
  vault_addr: Address,
  tx: Transaction,
) -> Bool {
  when orders is {
    [] -> False
    [o, ..rest] -> order_valid(o, grant, our_hash, vault_addr, tx) && orders_tail_valid(rest, grant, our_hash, vault_addr, tx)
  }
}

fn orders_tail_valid(
  orders: List<Output>,
  grant: AdapterGrant,
  our_hash: ByteArray,
  vault_addr: Address,
  tx: Transaction,
) -> Bool {
  when orders is {
    [] -> True
    [o, ..rest] -> order_valid(o, grant, our_hash, vault_addr, tx) && orders_tail_valid(rest, grant, our_hash, vault_addr, tx)
  }
}

fn order_valid(
  o: Output,
  grant: AdapterGrant,
  our_hash: ByteArray,
  vault_addr: Address,
  tx: Transaction,
) -> Bool {
  let no_ref_script =
    when o.reference_script is {
      None -> True
      _ -> False
    }
  when o.datum is {
    InlineDatum(d) -> {
      // A malformed order datum permanently locks funds (E19, observed on
      // preprod) — a decode crash here rejects the tx, which is correct.
      expect od: MOrderDatum = d
      no_ref_script && order_rules_ok(od, grant, our_hash, vault_addr, tx) && order_value_ok(od, o)
    }
    _ -> False
  }
}

/// The trigger cycle: the spent trigger UTxO must be replaced by an output
/// at the adapter address carrying at least its lovelace (self-sustaining
/// triggers; extra trigger outputs are allowed, fewer is not).
///
/// E31: non-ADA assets of the spent trigger must ALSO stay in the cycle —
/// the aggregate across adapter-address outputs must cover the trigger's
/// per-asset quantity. Otherwise tokens could leak to non-adapter outputs
/// and escape allowance-cap application. (Ledger conservation + this rule ⇒
/// only the spender's own inbound tokens could leak; trigger-borne tokens
/// cannot.) ADA-only triggers (the norm) are unaffected: empty asset list.
fn trigger_replaced(tx: Transaction, trigger: Input, our_hash: ByteArray) -> Bool {
  let addr = from_script(our_hash)
  let needed = lovelace_of(trigger.output.value)
  // ADA: a single replacement output at the adapter address covers the
  // trigger (semantics unchanged from the original rule).
  let ada_replaced =
    list.any(tx.outputs, fn(o) { o.address == addr && lovelace_of(o.value) >= needed })
  let adapter_outs = list.filter(tx.outputs, fn(o) { o.address == addr })
  let trigger_assets = filter_non_ada(flatten(trigger.output.value))
  ada_replaced && all_trigger_assets_preserved(adapter_outs, trigger_assets)
}

/// E31: every non-ADA trigger asset must appear in adapter-address outputs
/// with aggregate quantity ≥ the trigger's (explicit empty base case — E26).
fn all_trigger_assets_preserved(
  adapter_outs: List<Output>,
  need: List<(PolicyId, AssetName, Int)>,
) -> Bool {
  when need is {
    [] -> True
    [(p, n, q), ..rest] ->
      total_asset_qty(adapter_outs, p, n) >= q && all_trigger_assets_preserved(adapter_outs, rest)
  }
}

/// Aggregate quantity of (policy, name) across the given outputs.
fn total_asset_qty(outs: List<Output>, p: PolicyId, n: AssetName) -> Int {
  list.foldr(outs, 0, fn(o, acc) { acc + qty_in_flat(flatten(o.value), p, n) })
}

fn qty_in_flat(flat: List<(PolicyId, AssetName, Int)>, p: PolicyId, n: AssetName) -> Int {
  when flat is {
    [] -> 0
    [(pp, nn, q), ..rest] ->
      if pp == p && nn == n { q + qty_in_flat(rest, p, n) } else { qty_in_flat(rest, p, n) }
  }
}

// ================================================================= order rules (SPEC §6.3)

/// Rules 1–8 of the verified rule set, on a decoded order datum.
pub fn order_rules_ok(
  od: MOrderDatum,
  grant: AdapterGrant,
  our_hash: ByteArray,
  vault_addr: Address,
  tx: Transaction,
) -> Bool {
  // R2: canceller = OAMWithdrawScript(our adapter) — NEVER OAMSpendScript
  // (unconstrained cancel would route funds anywhere; E2).
  let canceller_ok =
    when od.canceller is {
      OAMWithdrawScript { script_hash } -> script_hash == our_hash
      _ -> False
    }
  // R3: success AND refund receivers = the vault's canonical address.
  let receivers_ok = od.success_receiver == vault_addr && od.refund_receiver == vault_addr
  // R4: step ∈ grant allowlist; Slice-1 = SwapExactIn{killable: true} only.
  let step_ok = step_rules_ok(od.step, grant)
  // R5: pool ∈ grant allowlist (E3: no fake/agent-created pools).
  let pool_ok = pool_allowed(od.lp_asset, grant)
  // R6: batcher fee bounded (E5: no inflated fees).
  let fee_ok = od.max_batcher_fee > 0 && od.max_batcher_fee <= grant.max_batcher_fee
  // R7: expiry required and bounded; killable enforced by R4 (E6).
  let expiry_ok = expiry_rules_ok(od.expiry_setting_opt, grant, tx)
  canceller_ok && receivers_ok && step_ok && pool_ok && fee_ok && expiry_ok
}

fn step_rules_ok(step: MOrderStep, grant: AdapterGrant) -> Bool {
  when step is {
    SwapExactIn { killable, .. } -> killable && list.has(grant.steps, 0)
    // Donation / PartialSwap / SwapMultiRouting / limit-style steps are
    // refused in Slice-1 (E7 + Gendo §2.2 rationale).
    _ -> False
  }
}

fn pool_allowed(lp: MAsset, grant: AdapterGrant) -> Bool {
  list.any(grant.pools, fn(k) { k.policy_id == lp.policy_id && k.asset_name == lp.asset_name })
}

fn expiry_rules_ok(exp: Option<(Int, Int)>, grant: AdapterGrant, tx: Transaction) -> Bool {
  let tx_upper =
    when tx.validity_range.upper_bound.bound_type is {
      Finite(n) -> n
      _ -> -1
    }
  when exp is {
    Some((t, tip)) ->
      t >= 0 && t <= tx_upper + grant.max_order_ttl && tip >= 0 && tip <= grant.max_cancel_tip
    None -> False
  }
}

/// R8 (+ value-shape guard): exactly one non-ADA asset (the swap input),
/// ADA ≥ max_batcher_fee, and the token quantity matches the step when the
/// amount is specific. Extra-token smuggling is additionally bounded by the
/// vault's caps (defense in depth).
pub fn order_value_ok(od: MOrderDatum, output: Output) -> Bool {
  let ada_ok = lovelace_of(output.value) >= od.max_batcher_fee
  let non_ada = filter_non_ada(flatten(output.value))
  let one_asset = list.length(non_ada) == 1
  let amount_ok =
    when non_ada is {
      [(_, _, q)] -> expected_amount_ok(od.step, q)
      _ -> False
    }
  ada_ok && one_asset && amount_ok
}

fn filter_non_ada(flat: List<(PolicyId, AssetName, Int)>) -> List<(PolicyId, AssetName, Int)> {
  when flat is {
    [] -> []
    [(p, n, q), ..rest] ->
      if p == ada_policy_id && n == ada_asset_name {
        filter_non_ada(rest)
      } else {
        [(p, n, q), ..filter_non_ada(rest)]
      }
  }
}

fn expected_amount_ok(step: MOrderStep, qty: Int) -> Bool {
  when step is {
    SwapExactIn { swap_amount_option, .. } ->
      when swap_amount_option is {
        SAOSpecificAmount { swap_amount } -> qty == swap_amount && swap_amount > 0
        SAOAll { .. } -> qty > 0
      }
    _ -> False
  }
}