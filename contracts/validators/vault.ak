/// The vault core validator — thin shell over `vault_logic` (pure, testable).
///
/// Spend-purpose only in Slice 1. Every other purpose (mint/withdraw/publish/
/// vote/propose) is denied by default.
///
/// Design contract: SPEC.md §6.1, §18. Rules: lib/vault_logic.ak.

use cardano/script_context.{ScriptContext}
use cardano/transaction.{OutputReference, Transaction}
use types.{VaultDatum, VaultRedeemer}
use vault_logic.{vault_spend}

validator vault {
  spend(datum: Option<VaultDatum>, redeemer: VaultRedeemer, _input: OutputReference, self: Transaction) {
    vault_spend(datum, redeemer, self)
  } else (_ctx: ScriptContext) {
    False
  }
}