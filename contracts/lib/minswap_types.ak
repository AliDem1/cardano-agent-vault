/// Mirror of Minswap V2's on-chain types.
///
/// Source of truth: `minswap/minswap-dex-v2` @ `c3293ad` (v2.0.0 official
/// release, 2024-07-10 — repo verified frozen; no commits since), file
/// `lib/amm_dex_v2/types.ak`. Field order and constructor order MUST match
/// the wire schema exactly (CBOR constr alternatives are positional).
///
/// A mirror mismatch fails safe (decode crash = reject). The OQ-2 gate is
/// RESOLVED (2026-12-19): 451/486 real mainnet order datums decode
/// field-identically + re-encode byte-identically through this mirror; 35
/// structurally foreign datums all fail closed. Re-run:
/// scripts/verify-minswap-real-datums.mjs — docs/VERIFIED_API_FACTS.md §OQ-2.

use cardano/address.{Address}
use cardano/assets.{AssetName, PolicyId}

/// Minswap's `Asset` (policy_id, asset_name).
pub type MAsset {
  policy_id: PolicyId,
  asset_name: AssetName,
}

/// Minswap's `OrderAuthorizationMethod` — who may cancel an order.
pub type MOrderAuthorizationMethod {
  OAMSignature { pub_key_hash: ByteArray }
  OAMSpendScript { script_hash: ByteArray }
  OAMWithdrawScript { script_hash: ByteArray }
  OAMMintScript { script_hash: ByteArray }
}

/// Minswap's `ExtraOrderDatum` — datum attachment for receiver outputs.
pub type MExtraOrderDatum {
  EODNoDatum
  EODDatumHash { hash: ByteArray }
  EODInlineDatum { hash: ByteArray }
}

pub type MSwapAmountOption {
  SAOSpecificAmount { swap_amount: Int }
  SAOAll { deducted_amount: Int }
}

pub type MDepositAmountOption {
  DAOSpecificAmount { deposit_amount_a: Int, deposit_amount_b: Int }
  DAOAll { deducted_amount_a: Int, deducted_amount_b: Int }
}

pub type MWithdrawAmountOption {
  WAOSpecificAmount { withdrawal_lp_amount: Int }
  WAOAll { deducted_amount_lp: Int }
}

/// Minswap's `SwapRouting` (used by SwapMultiRouting).
pub type MSwapRouting {
  lp_asset: MAsset,
  a_to_b_direction: Bool,
}

/// Minswap's `OrderStep` — ALL 11 variants, in declaration order
/// (SwapExactIn = 0 … Donation = 10). Slice-1 of policy-vault accepts
/// discriminant 0 only; the rest exist so the deserializer never
/// mis-decodes a real order.
pub type MOrderStep {
  SwapExactIn {
    a_to_b_direction: Bool,
    swap_amount_option: MSwapAmountOption,
    minimum_receive: Int,
    killable: Bool,
  }
  StopLoss {
    a_to_b_direction: Bool,
    swap_amount_option: MSwapAmountOption,
    stop_loss_receive: Int,
  }
  OCO {
    a_to_b_direction: Bool,
    swap_amount_option: MSwapAmountOption,
    minimum_receive: Int,
    stop_loss_receive: Int,
    killable: Bool,
  }
  SwapExactOut {
    a_to_b_direction: Bool,
    maximum_swap_amount_option: MSwapAmountOption,
    expected_receive: Int,
    killable: Bool,
  }
  Deposit {
    deposit_amount_option: MDepositAmountOption,
    minimum_lp: Int,
    killable: Bool,
  }
  Withdraw {
    withdrawal_amount_option: MWithdrawAmountOption,
    minimum_asset_a: Int,
    minimum_asset_b: Int,
    killable: Bool,
  }
  ZapOut {
    a_to_b_direction: Bool,
    withdrawal_amount_option: MWithdrawAmountOption,
    minimum_receive: Int,
    killable: Bool,
  }
  PartialSwap {
    a_to_b_direction: Bool,
    total_swap_amount: Int,
    io_ratio_numerator: Int,
    io_ratio_denominator: Int,
    hops: Int,
    minimum_swap_amount_required: Int,
    max_batcher_fee_each_time: Int,
  }
  WithdrawImbalance {
    withdrawal_amount_option: MWithdrawAmountOption,
    ratio_asset_a: Int,
    ratio_asset_b: Int,
    minimum_asset_a: Int,
    killable: Bool,
  }
  SwapMultiRouting {
    routings: List<MSwapRouting>,
    swap_amount_option: MSwapAmountOption,
    minimum_receive: Int,
  }
  Donation
}

/// Minswap's `OrderDatum` — the exact wire schema of an order UTxO's
/// inline datum (field order per types.ak).
pub type MOrderDatum {
  canceller: MOrderAuthorizationMethod,
  refund_receiver: Address,
  refund_receiver_datum: MExtraOrderDatum,
  success_receiver: Address,
  success_receiver_datum: MExtraOrderDatum,
  lp_asset: MAsset,
  step: MOrderStep,
  max_batcher_fee: Int,
  expiry_setting_opt: Option<(Int, Int)>,
}

/// The adapter's redeemer. Discriminants: PlaceOrder = 0.
/// (CancelOrder arrives in Slice 2 / PV-201 — appended AFTER PlaceOrder so
/// its discriminant stays stable.)
pub type AdapterRedeemer {
  PlaceOrder
}