/// The Minswap V2 adapter validator — thin shell over `minswap_rules`.
///
/// Slice-1: the `spend` purpose validates order PLACEMENT triggered by
/// spending a trigger UTxO at the adapter's own address. Every other purpose
/// (withdraw/cancel, publish, mint, vote, propose) is denied by default;
/// cancellation arrives in Slice 2 (PV-201).
///
/// Design contract: SPEC.md §6.2–6.3. Rules: lib/minswap_rules.ak.

use cardano/script_context.{ScriptContext}
use cardano/transaction.{OutputReference, Transaction}
use minswap_rules.{placement_ok}
use minswap_types.{AdapterRedeemer}

validator minswap_adapter {
  spend(datum: Option<Data>, redeemer: AdapterRedeemer, input: OutputReference, self: Transaction) {
    placement_ok(datum, redeemer, input, self)
  } else (_ctx: ScriptContext) {
    False
  }
}