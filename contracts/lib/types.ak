/// Shared datum/redeemer types for the cardano-agent-vault core.
///
/// FIELD ORDER IS PART OF THE CBOR ENCODING CONTRACT (SPEC.md §18.1).
/// Never reorder fields; new fields append at the end; any schema change
/// = a new audit scope. Discriminants (constr alternatives) are pinned by
/// tests in vault_logic.test.ak.

use cardano/assets.{AssetName, PolicyId}

/// An asset identity. ADA convention: `ada_policy_id` / `ada_asset_name`
/// from cardano/assets (the empty-unit convention — pinned by tests).
pub type AssetKey {
  policy_id: PolicyId,
  asset_name: AssetName,
}

/// A per-asset limit; `cap` doubles as the spent amount in accounting lists.
pub type AssetCap {
  key: AssetKey,
  cap: Int,
}

/// Owner-pinned adapter registration (Config datum). Fail closed: a protocol
/// upgrade changes the order-script hash → no new orders for that adapter
/// until owners re-pin (threat edge E13).
pub type AdapterRef {
  adapter_script: ByteArray, // 28-byte script hash of the adapter validator
  order_script: ByteArray,   // 28-byte script hash of the protocol's order script
}

/// Per-adapter permission inside an allowance (owner-set at grant time).
pub type AdapterGrant {
  adapter_script: ByteArray, // which adapter this grant authorizes
  pools: List<AssetKey>,     // allowed lp_asset identities
  steps: List<Int>,          // allowed OrderStep discriminants (Slice-1: [0] = SwapExactIn)
  max_batcher_fee: Int,      // lovelace cap per order
  max_order_ttl: Int,        // slack allowed beyond the tx upper bound for order expiry
  max_cancel_tip: Int,       // lovelace cap for expired-order cancellation tips
}

pub type ConfigDatum {
  owners: List<ByteArray>,   // pub-key hashes (28 bytes); distinct, non-empty
  threshold: Int,            // m-of-n; 1 <= threshold <= len(owners)
  adapters: List<AdapterRef>,
  paused: Bool,
}

pub type AllowanceDatum {
  agent: ByteArray,          // agent pub-key hash (28 bytes) — signs AgentSpend
  vault_script: ByteArray,   // vault validator script hash (CLI fills from blueprint)
  tx_caps: List<AssetCap>,   // per-tx per-asset caps (ADA entry required for ADA outflow)
  window_cap: List<AssetCap>,// per-window per-asset caps; invariant tx_cap <= window_cap
  window_start: Int,         // POSIX ms — OQ-3 resolved: Plutus V3 scripts see
                             //   tx.validity_range in POSIX ms (ledger converts the
                             //   tx body's slot bounds); write windows in ms
  window_end: Int,           // exclusive upper bound (POSIX ms)
  window_spent: List<AssetCap>, // accounting; monotonically increasing; updated on continuation
  max_fee: Int,              // lovelace cap on the tx fee
  grants: List<AdapterGrant>,
  /// E30: identity `(tx_id, output_index)` of the LEGIT Config UTxO this
  /// allowance was issued under. Outputs at a script address are free to
  /// create, so a look-alike Config can be planted and referenced; every
  /// path that reads config authenticates the tx's reference input against
  /// this pin. Rotating the config invalidates allowances pinned to the old
  /// UTxO (fail closed) until owners re-issue.
  config_ref: (ByteArray, Int),
}

/// Discriminants: Config = 0, Allowance = 1.
pub type VaultDatum {
  Config(ConfigDatum)
  Allowance(AllowanceDatum)
}

pub type OwnerAction {
  Sweep
  UpdateConfig { config: ConfigDatum }
  SetPaused { paused: Bool }
  Revoke
}

/// Discriminants: AgentSpend = 0, CoSignedSpend = 1, OwnerManage = 2.
pub type VaultRedeemer {
  AgentSpend
  CoSignedSpend
  OwnerManage { action: OwnerAction }
}