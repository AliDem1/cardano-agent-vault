/// Test suite for the vault core logic — the deny-by-default rule matrix.
///
/// Every test calls the PUBLIC entry (`vault_spend`) with hand-built
/// transactions (`transaction.placeholder` + record updates). Inline datums
/// are produced through the proven serialise → deserialise chain (probe p7/p10).
///
/// The `datum_constr_indices` test is the GATE for the shape guards: if Aiken's
/// constr-index round-trip ever changes, this fails first and the guards in
/// vault_logic.ak must be revisited.

use aiken/builtin.{unconstr_fields, unconstr_index}
use aiken/cbor.{deserialise, serialise}
use aiken/collection/list
use aiken/interval
use cardano/address.{Address, from_script, from_verification_key, Script}
use cardano/certificate.{Certificate}
use cardano/governance.{GovernanceAction, GovernanceActionId, ProposalProcedure, Voter, Vote}
use cardano/assets.{
  AssetName, PolicyId, Assets, ada_asset_name, ada_policy_id, add, from_asset, from_lovelace,
}
use cardano/transaction.{
  InlineDatum, Input, NoDatum, Output, OutputReference, Transaction, placeholder,
}
use types.{
  AdapterGrant, AdapterRef, AllowanceDatum, AssetCap, AssetKey, ConfigDatum,
  OwnerManage, Revoke, SetPaused, Sweep, UpdateConfig, VaultDatum,
  AgentSpend, CoSignedSpend,
}
use vault_logic.{vault_spend}

// ================================================================= fixtures

const txid: ByteArray = #"0000000000000000000000000000000000000000000000000000000000000000"
const agent: ByteArray = #"aa"
const owner1: ByteArray = #"bb"
const owner2: ByteArray = #"cc"
const vault_hash: ByteArray = #"11"
const adapter_hash: ByteArray = #"dd"
const order_hash: ByteArray = #"ee"
const pool_policy: PolicyId = #"0a11c3"
const pool_name: AssetName = #"0bee"

const in_ada: Int = 100_000_000
const cfg_ada: Int = 2_000_000

fn to_data(v: VaultDatum) -> Data {
  expect Some(d) = deserialise(serialise(v))
  d
}

fn ada_cap(cap: Int) -> AssetCap {
  AssetCap { key: AssetKey { policy_id: ada_policy_id, asset_name: ada_asset_name }, cap }
}

fn token_cap(cap: Int) -> AssetCap {
  AssetCap { key: AssetKey { policy_id: pool_policy, asset_name: pool_name }, cap }
}

fn vault_address() -> Address {
  from_script(vault_hash)
}

fn adapter_address() -> Address {
  from_script(adapter_hash)
}

fn order_address() -> Address {
  from_script(order_hash)
}

fn base_config() -> ConfigDatum {
  ConfigDatum {
    owners: [owner1],
    threshold: 1,
    adapters: [AdapterRef { adapter_script: adapter_hash, order_script: order_hash }],
    paused: False,
  }
}

fn base_grants() -> List<AdapterGrant> {
  [
    AdapterGrant {
      adapter_script: adapter_hash,
      pools: [AssetKey { policy_id: pool_policy, asset_name: pool_name }],
      steps: [0],
      max_batcher_fee: 2_000_000,
      max_order_ttl: 10_000,
      max_cancel_tip: 1_000_000,
    },
  ]
}

fn base_allowance(spent: List<AssetCap>, grants: List<AdapterGrant>) -> AllowanceDatum {
  AllowanceDatum {
    agent,
    vault_script: vault_hash,
    tx_caps: [ada_cap(50_000_000)],
    window_cap: [ada_cap(100_000_000)],
    window_start: 1_000,
    window_end: 2_000,
    window_spent: spent,
    max_fee: 200_000,
    grants,
    // E30 pin: the config_ref fixture's identity (txid, 1) — see config_ref().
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

fn allowance_input(allow: AllowanceDatum) -> Input {
  mk_input(vault_address(), from_lovelace(in_ada), Some(VaultDatum.Allowance(allow)), 0)
}

fn config_ref(cfg: ConfigDatum) -> Input {
  mk_input(vault_address(), from_lovelace(cfg_ada), Some(VaultDatum.Config(cfg)), 1)
}

fn trigger_input() -> Input {
  mk_input(adapter_address(), from_lovelace(1_500_000), None, 2)
}

fn order_output(ada: Int) -> Output {
  // The vault never decodes order datums (the adapter does) — NoDatum here is
  // fine for vault-level tests.
  mk_output(order_address(), from_lovelace(ada), None)
}

/// Standard transaction builder:
/// - allowance input: 100 ADA
/// - continuation output: (100 − spent) ADA at the vault address, carrying the
///   expected post-spend datum (window_spent = prior + spent)
/// - config as the single reference input
/// - optional adapter trigger input + order output
fn std_tx(
  spent_ada: Int,
  signatories: List<ByteArray>,
  with_orders: Bool,
  with_trigger: Bool,
  cfg: ConfigDatum,
  tx_caps: List<AssetCap>,
  window_caps: List<AssetCap>,
  prior_spent: Int,
) -> Transaction {
  let grants = base_grants()
  // No zero-entries: an empty prior-spent list, exactly as the code's merge produces.
  let prior_caps =
    if prior_spent == 0 { [] } else { [ada_cap(prior_spent)] }
  let cont_spent =
    if prior_spent + spent_ada == 0 {
      []
    } else {
      [ada_cap(prior_spent + spent_ada)]
    }
  let allow =
    AllowanceDatum {
      ..base_allowance(prior_caps, grants),
      tx_caps,
      window_cap: window_caps,
    }
  let cont =
    AllowanceDatum {
      ..base_allowance(cont_spent, grants),
      tx_caps,
      window_cap: window_caps,
    }
  let inputs =
    if with_trigger {
      [allowance_input(allow), trigger_input()]
    } else {
      [allowance_input(allow)]
    }
  let cont_out = mk_output(vault_address(), from_lovelace(in_ada - spent_ada), Some(VaultDatum.Allowance(cont)))
  let outputs =
    if with_orders {
      [cont_out, order_output(5_000_000)]
    } else {
      [cont_out]
    }
  Transaction {
    ..placeholder,
    inputs,
    reference_inputs: [config_ref(cfg)],
    outputs,
    extra_signatories: signatories,
    validity_range: interval.between(1_000, 2_000),
  }
}

fn simple_tx() -> Transaction {
  std_tx(10_000_000, [agent], False, False, base_config(), [ada_cap(50_000_000)], [ada_cap(100_000_000)], 0)
}

fn simple_datum() -> Option<VaultDatum> {
  Some(VaultDatum.Allowance(base_allowance([], base_grants())))
}

// ================================================================= gates

/// GATE TEST: pins the constr-index assumptions behind the shape guards.
test datum_constr_indices() {
  let cfg_d = to_data(VaultDatum.Config(base_config()))
  let allow_d = to_data(VaultDatum.Allowance(base_allowance([], base_grants())))
  unconstr_index(cfg_d) == 0 &&
  unconstr_index(allow_d) == 1 &&
  list.length(unconstr_fields(cfg_d)) == 1 &&
  list.length(unconstr_fields(allow_d)) == 1
}

// ================================================================= agent path

test agent_spend_valid() {
  vault_spend(simple_datum(), AgentSpend, simple_tx())
}

test agent_spend_wrong_signature() {
  let tx = Transaction { ..simple_tx(), extra_signatories: [] }
  vault_spend(simple_datum(), AgentSpend, tx) == False
}

test agent_spend_paused() {
  let cfg = ConfigDatum { ..base_config(), paused: True }
  let tx = std_tx(10_000_000, [agent], False, False, cfg, [ada_cap(50_000_000)], [ada_cap(100_000_000)], 0)
  vault_spend(simple_datum(), AgentSpend, tx) == False
}

test agent_spend_window_violation() {
  let tx = Transaction { ..simple_tx(), validity_range: interval.between(5_000, 6_000) }
  vault_spend(simple_datum(), AgentSpend, tx) == False
}

test agent_spend_over_tx_cap() {
  // spend 10 ADA against a 5 ADA tx cap. The datum passed to vault_spend MUST
  // match the tx's embedded allowance datum exactly — otherwise the mismatch
  // check refuses first and this test passes for the WRONG reason (found by
  // the 0.3.15 mutation battery: disabling tx_caps_ok did NOT flip this test).
  let allow =
    AllowanceDatum {
      ..base_allowance([], base_grants()),
      tx_caps: [ada_cap(5_000_000)],
      window_cap: [ada_cap(100_000_000)],
    }
  let tx = std_tx(10_000_000, [agent], False, False, base_config(), [ada_cap(5_000_000)], [ada_cap(100_000_000)], 0)
  vault_spend(Some(VaultDatum.Allowance(allow)), AgentSpend, tx) == False
}

test agent_spend_over_window_cap() {
  // prior 5 + spent 10 = 15 ADA against a 12 ADA window cap; tx cap 10 keeps
  // the grant-time invariant (tx <= window) intact so the failure comes from
  // the WINDOW cap specifically.
  let allow =
    AllowanceDatum {
      ..base_allowance([ada_cap(5_000_000)], base_grants()),
      tx_caps: [ada_cap(10_000_000)],
      window_cap: [ada_cap(12_000_000)],
    }
  let tx = std_tx(10_000_000, [agent], False, False, base_config(), [ada_cap(10_000_000)], [ada_cap(12_000_000)], 5_000_000)
  vault_spend(Some(VaultDatum.Allowance(allow)), AgentSpend, tx) == False
}

test agent_spend_window_start_violation() {
  // LOWER bound of the window: the tx validity range must not start BEFORE
  // window_start (the tx could otherwise execute outside the allowance
  // window). Mutation-proven 0.3.15: flips when validity_within's lo_ok is
  // disabled (before this test, nothing covered the lower bound).
  let tx = Transaction { ..simple_tx(), validity_range: interval.between(500, 1_500) }
  vault_spend(simple_datum(), AgentSpend, tx) == False
}

test agent_spend_invariant_tx_cap_above_window_denied() {
  // Grant-time invariant RE-CHECKED at spend: a tx cap above the window cap
  // (150 > 100 ADA) denies the spend even though 10 ADA fits both caps —
  // missing window coverage = deny-by-default. Mutation-proven 0.3.15:
  // flips when invariant_on_caps' coverage check is skipped (only the
  // generated differential test covered it before).
  let allow =
    AllowanceDatum {
      ..base_allowance([], base_grants()),
      tx_caps: [ada_cap(150_000_000)],
      window_cap: [ada_cap(100_000_000)],
    }
  let tx = std_tx(10_000_000, [agent], False, False, base_config(), [ada_cap(150_000_000)], [ada_cap(100_000_000)], 0)
  vault_spend(Some(VaultDatum.Allowance(allow)), AgentSpend, tx) == False
}

test agent_spend_at_tx_cap_exact_boundary_accepted() {
  // Spend EXACTLY the tx cap (5 ADA vs 5 ADA cap) → accepted: the rule is
  // inclusive (`d.cap <= c`). Pins the chain-side boundary so an off-by-one
  // mutation (`<` instead of `<=`) flips it red. Datum matches the tx input
  // exactly (invariant #16).
  let allow =
    AllowanceDatum {
      ..base_allowance([], base_grants()),
      tx_caps: [ada_cap(5_000_000)],
      window_cap: [ada_cap(100_000_000)],
    }
  let tx = std_tx(5_000_000, [agent], False, False, base_config(), [ada_cap(5_000_000)], [ada_cap(100_000_000)], 0)
  vault_spend(Some(VaultDatum.Allowance(allow)), AgentSpend, tx)
}

test agent_spend_window_cap_exact_boundary_accepted() {
  // prior 90 + spent 10 == window cap 100 EXACTLY → accepted: inclusive
  // (`already + d.cap <= w`). Mutation-proven design 0.3.16: a strict `<`
  // off-by-one flips this test red.
  let allow = base_allowance([ada_cap(90_000_000)], base_grants())
  let tx = std_tx(10_000_000, [agent], False, False, base_config(), [ada_cap(50_000_000)], [ada_cap(100_000_000)], 90_000_000)
  vault_spend(Some(VaultDatum.Allowance(allow)), AgentSpend, tx)
}

test agent_spend_missing_cap_entry() {
  // ADA outflow with NO ADA cap entry → deny (Gendo rule: "no lovelace cap → reject").
  // Datum param matches the tx input exactly so the failure comes from the
  // missing cap entry, not from a datum mismatch.
  let allow =
    AllowanceDatum {
      ..base_allowance([], base_grants()),
      tx_caps: [],
      window_cap: [ada_cap(100_000_000)],
    }
  let tx = std_tx(10_000_000, [agent], False, False, base_config(), [], [ada_cap(100_000_000)], 0)
  vault_spend(Some(VaultDatum.Allowance(allow)), AgentSpend, tx) == False
}

test agent_spend_fee_over_max() {
  let tx = Transaction { ..simple_tx(), fee: 999_999_999 }
  vault_spend(simple_datum(), AgentSpend, tx) == False
}

test agent_spend_fee_exactly_at_max_accepted() {
  // Inclusive boundary: fee == max_fee must PASS (rule is fee <= max_fee).
  // Pins the boundary so a future ` < ` regression is caught.
  let tx = Transaction { ..simple_tx(), fee: 200_000 }
  vault_spend(simple_datum(), AgentSpend, tx)
}

test agent_spend_no_continuation() {
  let tx = Transaction { ..simple_tx(), outputs: [] }
  vault_spend(simple_datum(), AgentSpend, tx) == False
}

test agent_spend_tampered_continuation_caps() {
  // continuation datum carries DIFFERENT caps than the input → must not match expected
  let tampered =
    AllowanceDatum {
      ..base_allowance([ada_cap(10_000_000)], base_grants()),
      tx_caps: [ada_cap(999_999_999)],
    }
  let tx = Transaction {
    ..simple_tx(),
    outputs: [mk_output(vault_address(), from_lovelace(90_000_000), Some(VaultDatum.Allowance(tampered)))],
  }
  vault_spend(simple_datum(), AgentSpend, tx) == False
}

test agent_spend_two_allowance_inputs() {
  let allow = base_allowance([], base_grants())
  let tx = Transaction {
    ..simple_tx(),
    inputs: [allowance_input(allow), allowance_input(allow)],
  }
  vault_spend(Some(VaultDatum.Allowance(allow)), AgentSpend, tx) == False
}

test agent_spend_foreign_input() {
  // a non-allowance input at a random key address (not an adapter trigger) → deny
  let foreign = mk_input(from_verification_key(#"99"), from_lovelace(1_000_000), None, 7)
  let tx = simple_tx()
  let tx2 = Transaction { ..tx, inputs: [foreign, ..tx.inputs] }
  vault_spend(simple_datum(), AgentSpend, tx2) == False
}

test agent_spend_input_at_unregistered_script_denied() {
  // Every NON-allowance input must be a pinned-adapter trigger. An extra
  // input at any other script address (here: unregistered script #"77")
  // → deny. Mutation-proven 0.3.18: dropping the adapter_pinned check in
  // all_triggers flips this red (the foreign-INPUT leg was tested; the
  // registered-script leg was not).
  let tx = Transaction {
    ..simple_tx(),
    inputs: [
      mk_input(vault_address(), from_lovelace(in_ada), Some(VaultDatum.Allowance(base_allowance([], base_grants()))), 0),
      mk_input(from_script(#"77"), from_lovelace(cfg_ada), None, 7),
    ],
  }
  vault_spend(simple_datum(), AgentSpend, tx) == False
}

test agent_spend_orders_without_grant_denied() {
  // Order output at a REGISTERED order-script address, but the allowance
  // carries NO grant for that adapter → the orders_ok grants-leg denies.
  // (The adapter side pins grants per-order; the vault side re-checks the
  // grant exists before any order output is acceptable.) Mutation-proven
  // 0.3.18: dropping the grant check flips this red.
  let allow = base_allowance([], []) // no grants
  let cont = base_allowance([ada_cap(10_000_000)], [])
  let tx = Transaction {
    ..placeholder,
    inputs: [
      mk_input(vault_address(), from_lovelace(in_ada), Some(VaultDatum.Allowance(allow)), 0),
      trigger_input(),
    ],
    reference_inputs: [config_ref(base_config())],
    outputs: [
      order_output(5_000_000),
      mk_output(vault_address(), from_lovelace(in_ada - 10_000_000), Some(VaultDatum.Allowance(cont))),
    ],
    extra_signatories: [agent],
    validity_range: interval.between(1_000, 2_000),
  }
  vault_spend(Some(VaultDatum.Allowance(allow)), AgentSpend, tx) == False
}

test agent_spend_parameter_datum_mismatch_refused() {
  // The datum PARAMETER must EQUAL the tx's embedded allowance datum
  // (belt-and-suspenders: the ledger always passes the spent input's own
  // datum, but a mismatch must refuse — the invariant-#16 false-reason
  // class). Input carries NO grants; the parameter (simple_datum) carries
  // base_grants() → every other field identical. Mutation-proven 0.3.18:
  // forcing the matches leg True flips this red.
  let tx = Transaction {
    ..placeholder,
    inputs: [mk_input(vault_address(), from_lovelace(in_ada), Some(VaultDatum.Allowance(base_allowance([], []))), 0)],
    reference_inputs: [config_ref(base_config())],
    outputs: [
      mk_output(vault_address(), from_lovelace(in_ada - 10_000_000), Some(VaultDatum.Allowance(base_allowance([ada_cap(10_000_000)], base_grants())))),
    ],
    extra_signatories: [agent],
    validity_range: interval.between(1_000, 2_000),
  }
  vault_spend(simple_datum(), AgentSpend, tx) == False
}

test agent_spend_continuation_at_wrong_address_denied() {
  // The continuation (allowance output carrying the post-spend datum) MUST
  // sit at the vault's canonical address. An allowance-datum output routed
  // elsewhere → the accounting leg denies. Mutation-proven 0.3.19: dropping
  // the at_vault check flips this red (the leg was untested — every other
  // cont_ok leg has a dedicated mutation).
  let allow = base_allowance([], base_grants())
  let tx = Transaction {
    ..placeholder,
    inputs: [mk_input(vault_address(), from_lovelace(in_ada), Some(VaultDatum.Allowance(allow)), 0)],
    reference_inputs: [config_ref(base_config())],
    outputs: [
      mk_output(from_verification_key(owner1), from_lovelace(in_ada - 10_000_000), Some(VaultDatum.Allowance(base_allowance([ada_cap(10_000_000)], base_grants())))),
    ],
    extra_signatories: [agent],
    validity_range: interval.between(1_000, 2_000),
  }
  vault_spend(Some(VaultDatum.Allowance(allow)), AgentSpend, tx) == False
}

test agent_spend_with_mint() {
  let tx = Transaction { ..simple_tx(), mint: from_asset(#"ff", #"", 1) }
  vault_spend(simple_datum(), AgentSpend, tx) == False
}

test agent_spend_with_withdrawal() {
  let tx = Transaction { ..simple_tx(), withdrawals: [Pair(Script(adapter_hash), 0)] }
  vault_spend(simple_datum(), AgentSpend, tx) == False
}

test agent_spend_with_treasury_donation() {
  // no_forbidden_actions covers treasury_donation too (Conway field)
  let tx = Transaction { ..simple_tx(), treasury_donation: Some(1_000) }
  vault_spend(simple_datum(), AgentSpend, tx) == False
}

test agent_spend_with_certificate() {
  // no_forbidden_actions rejects a tx carrying a governance certificate.
  // (0.3.17: the certs/proposals/votes legs were untested — the stdlib makes
  // minimal fixtures easy: RetireStakePool + NicePoll + Vote.No.)
  let tx = Transaction {
    ..simple_tx(),
    certificates: [Certificate.RetireStakePool { stake_pool: #"dd", at_epoch: 1 }],
  }
  vault_spend(simple_datum(), AgentSpend, tx) == False
}

test agent_spend_with_proposal_procedure() {
  // no_forbidden_actions rejects a tx carrying a governance proposal.
  let tx = Transaction {
    ..simple_tx(),
    proposal_procedures: [
      ProposalProcedure {
        deposit: 1_000_000,
        return_address: Script(#"dd"),
        governance_action: GovernanceAction.NicePoll,
      },
    ],
  }
  vault_spend(simple_datum(), AgentSpend, tx) == False
}

test agent_spend_with_vote() {
  // no_forbidden_actions rejects a tx carrying a governance vote.
  let tx = Transaction {
    ..simple_tx(),
    votes: [
      Pair(
        Voter.StakePool(#"aa"),
        [Pair(GovernanceActionId { transaction: txid, proposal_procedure: 0 }, Vote.No)],
      ),
    ],
  }
  vault_spend(simple_datum(), AgentSpend, tx) == False
}

test agent_spend_wrong_datum_variant() {
  // AgentSpend redeemer with a Config datum → deny
  vault_spend(Some(VaultDatum.Config(base_config())), AgentSpend, simple_tx()) == False
}

test agent_spend_no_config_reference() {
  let tx = Transaction { ..simple_tx(), reference_inputs: [] }
  vault_spend(simple_datum(), AgentSpend, tx) == False
}

test agent_spend_two_config_references() {
  let tx = Transaction { ..simple_tx(), reference_inputs: [config_ref(base_config()), config_ref(base_config())] }
  vault_spend(simple_datum(), AgentSpend, tx) == False
}

// ================================================================= orders × trigger

test agent_spend_orders_with_trigger_valid() {
  let tx = std_tx(10_000_000, [agent], True, True, base_config(), [ada_cap(50_000_000)], [ada_cap(100_000_000)], 0)
  vault_spend(simple_datum(), AgentSpend, tx)
}

test agent_spend_orders_without_trigger() {
  let tx = std_tx(10_000_000, [agent], True, False, base_config(), [ada_cap(50_000_000)], [ada_cap(100_000_000)], 0)
  vault_spend(simple_datum(), AgentSpend, tx) == False
}

test agent_spend_trigger_without_orders() {
  let tx = std_tx(10_000_000, [agent], False, True, base_config(), [ada_cap(50_000_000)], [ada_cap(100_000_000)], 0)
  vault_spend(simple_datum(), AgentSpend, tx) == False
}

// ================================================================= tokens

test agent_spend_token_spend_valid() {
  // input: 100 ADA + 500 tok; continuation: 90 ADA + 400 tok (100 tok spent ≤ cap)
  let grants = base_grants()
  let allow =
    AllowanceDatum {
      ..base_allowance([], grants),
      tx_caps: [ada_cap(50_000_000), token_cap(200)],
      window_cap: [ada_cap(100_000_000), token_cap(500)],
    }
  let cont =
    AllowanceDatum {
      ..base_allowance([ada_cap(10_000_000), token_cap(100)], grants),
      tx_caps: [ada_cap(50_000_000), token_cap(200)],
      window_cap: [ada_cap(100_000_000), token_cap(500)],
    }
  let in_value = from_lovelace(in_ada) |> add(pool_policy, pool_name, 500)
  let cont_value = from_lovelace(90_000_000) |> add(pool_policy, pool_name, 400)
  let tx = Transaction {
    ..placeholder,
    inputs: [mk_input(vault_address(), in_value, Some(VaultDatum.Allowance(allow)), 0)],
    reference_inputs: [config_ref(base_config())],
    outputs: [mk_output(vault_address(), cont_value, Some(VaultDatum.Allowance(cont)))],
    extra_signatories: [agent],
    validity_range: interval.between(1_000, 2_000),
  }
  vault_spend(Some(VaultDatum.Allowance(allow)), AgentSpend, tx)
}

test agent_spend_token_without_cap() {
  // tokens spent (delta 100) but NO token cap entry → deny.
  // The continuation datum carries the correct expected window_spent so the
  // failure comes precisely from the missing tx/window cap entry.
  let grants = base_grants()
  let allow =
    AllowanceDatum {
      ..base_allowance([], grants),
      tx_caps: [ada_cap(50_000_000)],
      window_cap: [ada_cap(100_000_000), token_cap(500)],
    }
  let cont =
    AllowanceDatum {
      ..base_allowance([ada_cap(10_000_000), token_cap(100)], grants),
      tx_caps: [ada_cap(50_000_000)],
      window_cap: [ada_cap(100_000_000), token_cap(500)],
    }
  let in_value = from_lovelace(in_ada) |> add(pool_policy, pool_name, 500)
  let cont_value = from_lovelace(90_000_000) |> add(pool_policy, pool_name, 400)
  let tx = Transaction {
    ..placeholder,
    inputs: [mk_input(vault_address(), in_value, Some(VaultDatum.Allowance(allow)), 0)],
    reference_inputs: [config_ref(base_config())],
    outputs: [mk_output(vault_address(), cont_value, Some(VaultDatum.Allowance(cont)))],
    extra_signatories: [agent],
    validity_range: interval.between(1_000, 2_000),
  }
  vault_spend(Some(VaultDatum.Allowance(allow)), AgentSpend, tx) == False
}

// ================================================================= co-signed path

test co_signed_valid() {
  let tx = std_tx(10_000_000, [agent, owner1], False, False, base_config(), [ada_cap(50_000_000)], [ada_cap(100_000_000)], 0)
  vault_spend(simple_datum(), CoSignedSpend, tx)
}

test co_signed_over_cap_ok() {
  // 60 ADA spent against a 50 ADA tx cap — allowed WITH owner co-sign
  let tx = std_tx(60_000_000, [agent, owner1], False, False, base_config(), [ada_cap(50_000_000)], [ada_cap(100_000_000)], 0)
  let allow =
    AllowanceDatum {
      ..base_allowance([], base_grants()),
      tx_caps: [ada_cap(50_000_000)],
      window_cap: [ada_cap(100_000_000)],
    }
  vault_spend(Some(VaultDatum.Allowance(allow)), CoSignedSpend, tx)
}

test co_signed_missing_owner() {
  let tx = std_tx(60_000_000, [agent], False, False, base_config(), [ada_cap(50_000_000)], [ada_cap(100_000_000)], 0)
  vault_spend(simple_datum(), CoSignedSpend, tx) == False
}

test co_signed_agent_alone_insufficient() {
  // agent signature without owners under CoSignedSpend → deny
  let tx = std_tx(10_000_000, [agent], False, False, base_config(), [ada_cap(50_000_000)], [ada_cap(100_000_000)], 0)
  vault_spend(simple_datum(), CoSignedSpend, tx) == False
}

test co_signed_refuses_orders() {
  // Slice-1 rule: the co-signed path refuses order destinations
  let tx = std_tx(10_000_000, [agent, owner1], True, True, base_config(), [ada_cap(50_000_000)], [ada_cap(100_000_000)], 0)
  vault_spend(simple_datum(), CoSignedSpend, tx) == False
}

test co_signed_paused_refused() {
  // Pause is the owner's kill switch — it blocks the co-signed escalation
  // path too (not just plain AgentSpend). Owner sigs present, but paused.
  let paused_cfg = ConfigDatum { ..base_config(), paused: True }
  let tx = std_tx(10_000_000, [agent, owner1], False, False, paused_cfg, [ada_cap(50_000_000)], [ada_cap(100_000_000)], 0)
  vault_spend(simple_datum(), CoSignedSpend, tx) == False
}

// ================================================================= owner path

/// E30: owner actions are anchored to an allowance INPUT — the treasury-only
/// flow rides along in the same tx (its validator run sees the same anchor).
fn owner_sweep_tx() -> Transaction {
  let treasury = mk_input(vault_address(), from_lovelace(5_000_000), None, 3)
  let allow = base_allowance([], base_grants())
  Transaction {
    ..placeholder,
    inputs: [treasury, allowance_input(allow)],
    reference_inputs: [config_ref(base_config())],
    outputs: [mk_output(from_verification_key(owner1), from_lovelace(in_ada + 5_000_000), None)],
    extra_signatories: [owner1],
    validity_range: interval.between(1_000, 2_000),
  }
}

test owner_sweep_valid() {
  let tx = owner_sweep_tx()
  // Both validator runs of the same tx must pass: the anchor input's run
  // (datum = allowance) and the treasury input's run (datum = None).
  let anchor_run =
    vault_spend(
      Some(VaultDatum.Allowance(base_allowance([], base_grants()))),
      OwnerManage { action: Sweep },
      tx,
    )
  let treasury_run = vault_spend(None, OwnerManage { action: Sweep }, tx)
  anchor_run && treasury_run
}

test owner_sweep_missing_signature() {
  let tx = Transaction { ..owner_sweep_tx(), extra_signatories: [] }
  vault_spend(None, OwnerManage { action: Sweep }, tx) == False
}

test owner_threshold_two_of_two() {
  let cfg = ConfigDatum { ..base_config(), owners: [owner1, owner2], threshold: 2 }
  let tx = Transaction { ..owner_sweep_tx(), reference_inputs: [config_ref(cfg)], extra_signatories: [owner1] }
  vault_spend(None, OwnerManage { action: Sweep }, tx) == False
}

test owner_threshold_two_of_two_both_sign_accepted() {
  // Positive control for the threshold count: 2-of-2 with BOTH owners
  // signing must PASS (the negative test alone would hide an always-zero count).
  let cfg = ConfigDatum { ..base_config(), owners: [owner1, owner2], threshold: 2 }
  let tx = Transaction {
    ..owner_sweep_tx(),
    reference_inputs: [config_ref(cfg)],
    extra_signatories: [owner1, owner2],
  }
  vault_spend(None, OwnerManage { action: Sweep }, tx)
}

test owner_sweep_treasury_only_denied() {
  // E30: no allowance anchor → no authenticated config → refuse (fail closed;
  // beacon/token-anchored treasury flows arrive with Slice-3).
  let treasury = mk_input(vault_address(), from_lovelace(5_000_000), None, 3)
  let tx = Transaction {
    ..placeholder,
    inputs: [treasury],
    reference_inputs: [config_ref(base_config())],
    outputs: [mk_output(from_verification_key(owner1), from_lovelace(5_000_000), None)],
    extra_signatories: [owner1],
    validity_range: interval.between(1_000, 2_000),
  }
  vault_spend(None, OwnerManage { action: Sweep }, tx) == False
}

test owner_sweep_two_anchors_denied() {
  // E30: exactly one anchor per owner tx (mirrors the agent path's
  // single-allowance rule); batch sweeps run sequentially in Slice-1.
  let allow = base_allowance([], base_grants())
  let tx = Transaction {
    ..placeholder,
    inputs: [allowance_input(allow), allowance_input(allow)],
    reference_inputs: [config_ref(base_config())],
    outputs: [mk_output(from_verification_key(owner1), from_lovelace(2 * in_ada), None)],
    extra_signatories: [owner1],
    validity_range: interval.between(1_000, 2_000),
  }
  vault_spend(Some(VaultDatum.Allowance(allow)), OwnerManage { action: Sweep }, tx) == False
}

fn config_update_tx(new_cfg: ConfigDatum) -> Transaction {
  let tx = owner_sweep_tx()
  Transaction {
    ..tx,
    reference_inputs: [config_ref(base_config())],
    outputs: [
      mk_output(vault_address(), from_lovelace(cfg_ada), Some(VaultDatum.Config(new_cfg))),
      mk_output(from_verification_key(owner1), from_lovelace(5_000_000), None),
    ],
  }
}

test owner_update_config_valid() {
  let new_cfg = ConfigDatum { ..base_config(), threshold: 2, owners: [owner1, owner2] }
  vault_spend(None, OwnerManage { action: UpdateConfig { config: new_cfg } }, config_update_tx(new_cfg))
}

test owner_update_config_invalid_threshold() {
  let bad = ConfigDatum { ..base_config(), threshold: 0 }
  vault_spend(None, OwnerManage { action: UpdateConfig { config: bad } }, config_update_tx(bad)) == False
}

test owner_update_config_threshold_above_owners_denied() {
  // threshold 2 with ONE owner violates 1 <= threshold <= len(owners).
  // (invalid_threshold covers threshold 0 via the `>= 1` leg; THIS test pins
  // the upper leg — mutation-proven 0.3.16: relaxing `threshold <= len`
  // flips it red.)
  let bad = ConfigDatum { ..base_config(), threshold: 2 }
  vault_spend(None, OwnerManage { action: UpdateConfig { config: bad } }, config_update_tx(bad)) == False
}

test owner_update_config_duplicate_owners_denied() {
  // Duplicate owners violate config_valid's all_distinct leg (an m-of-n
  // with repeats lets the same key satisfy the threshold twice).
  // Mutation-proven 0.3.18: disabling all_distinct flips this red.
  let bad = ConfigDatum { ..base_config(), owners: [owner1, owner1], threshold: 1 }
  vault_spend(None, OwnerManage { action: UpdateConfig { config: bad } }, config_update_tx(bad)) == False
}

test owner_update_config_missing_output() {
  let new_cfg = ConfigDatum { ..base_config(), paused: True }
  // no output carries the new config → deny
  let tx = Transaction { ..owner_sweep_tx(), reference_inputs: [config_ref(base_config())] }
  vault_spend(None, OwnerManage { action: UpdateConfig { config: new_cfg } }, tx) == False
}

test owner_set_paused_valid() {
  let new_cfg = ConfigDatum { ..base_config(), paused: True }
  let tx = owner_sweep_tx()
  let tx2 = Transaction {
    ..tx,
    outputs: [
      mk_output(vault_address(), from_lovelace(cfg_ada), Some(VaultDatum.Config(new_cfg))),
      mk_output(from_verification_key(owner1), from_lovelace(5_000_000), None),
    ],
  }
  vault_spend(None, OwnerManage { action: SetPaused { paused: True } }, tx2)
}

fn revoke_tx(with_continuation: Bool) -> Transaction {
  let allow = base_allowance([], base_grants())
  let cont_out =
    if with_continuation {
      [mk_output(vault_address(), from_lovelace(100_000_000), Some(VaultDatum.Allowance(allow)))]
    } else {
      [mk_output(from_verification_key(owner1), from_lovelace(100_000_000), None)]
    }
  Transaction {
    ..placeholder,
    inputs: [allowance_input(allow)],
    reference_inputs: [config_ref(base_config())],
    outputs: cont_out,
    extra_signatories: [owner1],
    validity_range: interval.between(1_000, 2_000),
  }
}

test owner_revoke_valid() {
  let allow = base_allowance([], base_grants())
  vault_spend(Some(VaultDatum.Allowance(allow)), OwnerManage { action: Revoke }, revoke_tx(False))
}

test owner_revoke_with_continuation_denied() {
  let allow = base_allowance([], base_grants())
  vault_spend(Some(VaultDatum.Allowance(allow)), OwnerManage { action: Revoke }, revoke_tx(True)) == False
}

test owner_revoke_missing_signature() {
  let tx = Transaction { ..revoke_tx(False), extra_signatories: [] }
  let allow = base_allowance([], base_grants())
  vault_spend(Some(VaultDatum.Allowance(allow)), OwnerManage { action: Revoke }, tx) == False
}

test owner_revoke_with_extra_inputs_denied() {
  // Revoke must consume EXACTLY one input (the anchor allowance). An extra
  // input → deny. Mutation-proven 0.3.16: weakening single_input to `>= 1`
  // flips this test red (before it, the multi-input case was untested).
  let allow = base_allowance([], base_grants())
  let tx = Transaction {
    ..revoke_tx(False),
    inputs: [allowance_input(allow), mk_input(from_verification_key(owner1), from_lovelace(cfg_ada), None, 5)],
  }
  vault_spend(Some(VaultDatum.Allowance(allow)), OwnerManage { action: Revoke }, tx) == False
}

// ================================================================= multi-owner sigs

test agent_path_ignores_extra_owner_sigs() {
  // AgentSpend with owner signatures present is fine (owners aren't required,
  // but harmless) — the agent key must be present.
  let tx = std_tx(10_000_000, [agent, owner1], False, False, base_config(), [ada_cap(50_000_000)], [ada_cap(100_000_000)], 0)
  vault_spend(simple_datum(), AgentSpend, tx)
}

// ================================================================= E30: config authenticity
//
// Creating an output at a script address is FREE (validators gate spending
// their inputs, not output creation — same fact behind E23). An attacker can
// therefore PLANT a look-alike Config datum anywhere and reference it instead
// of the real one. These tests pin the fix: the allowance datum pins the
// legit config UTxO identity (tx_id, output_index) and every path that reads
// config authenticates the reference against that pin.

/// E30-a: planted config grants owner authority → theft. The attacker plants
/// a Config UTxO with their OWN key as owner, references IT (identity 9,
/// not the pinned 1), SIGNS WITH THEIR OWN KEY (the evil config's owner —
/// exactly what a real attacker does), and sweeps the victim's allowance
/// input with OwnerManage{Sweep}. Owner authority must come from the PINNED
/// config, so the pin — not the signature check — must reject this.
/// (Mutation-proven: disabling the pin or restoring the pre-fix owner_path
/// both turn this test RED — it fails for no other reason.)
test attack_planted_config_owner_sweep() {
  let evil_owner = #"ee"
  let evil = ConfigDatum { owners: [evil_owner], threshold: 1, adapters: [], paused: False }
  let tx = Transaction {
    ..simple_tx(),
    reference_inputs: [mk_input(vault_address(), from_lovelace(cfg_ada), Some(VaultDatum.Config(evil)), 9)],
    outputs: [mk_output(from_verification_key(evil_owner), from_lovelace(in_ada), None)],
    extra_signatories: [evil_owner],
  }
  vault_spend(simple_datum(), OwnerManage { action: Sweep }, tx) == False
}

/// E30-b: pause bypass via planted config copy. The attacker references an
/// unpaused config COPY at a different identity (9) instead of the pinned
/// one (1) — ignoring any pause the owner set on the real config UTxO. The
/// pin must reject the wrong identity even when the datum CONTENT is valid.
test attack_planted_config_pause_bypass() {
  let copy = base_config() // valid content, wrong identity
  let tx = std_tx(10_000_000, [agent], False, False, copy, [ada_cap(50_000_000)], [ada_cap(100_000_000)], 0)
  let tx2 = Transaction {
    ..tx,
    reference_inputs: [mk_input(vault_address(), from_lovelace(cfg_ada), Some(VaultDatum.Config(copy)), 9)],
  }
  vault_spend(simple_datum(), AgentSpend, tx2) == False
}