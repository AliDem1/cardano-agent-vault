/**
 * Differential mirror↔chain test generator.
 *
 * The TS limit mirror (sdk/src/limits.ts) is advisory; the Aiken validator is
 * the enforcer. Their stated contract: "every finding maps 1:1 to a validator
 * rejection, so an offline ok never contradicts an on-chain accept." This
 * generator makes that contract MECHANICALLY CHECKED:
 *
 *   1. define a scenario matrix spanning every rule the mirror models
 *      (tx/window caps, missing caps, fee, pause, window, invariant, boundary,
 *      zero/negative outflow)
 *   2. compute the mirror verdict for each via checkAgentSpend
 *   3. emit contracts/lib/differential.test.ak — a self-contained Aiken test
 *      per scenario that builds the matching tx + datum and asserts
 *      `vault_spend == mirrorVerdict`
 *
 * Green `aiken check` == the mirror and the chain agree on every scenario.
 * A RED test is a mirror↔chain divergence: investigate which side is wrong.
 *
 * Regenerate:  node --import tsx scripts/gen-differential-tests.mts
 * Drift guard: CI re-runs it and fails on a diff (same pattern as wire vectors).
 */

import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import {
  checkAgentSpend,
  AllowanceDatum,
  ConfigDatum,
  buildSwapExactInOrder,
  encodeOrderDatumCbor,
  encode,
  toHex,
  scriptAddress,
} from "../sdk/src/index.js";

// The SDK order-builder's output, encoded to CBOR hex — embedded in the
// generated adapter-legality test to prove the builder produces datums the
// adapter's placement rules ACCEPT (closes the builder↔adapter loop).
const BUILDER_ORDER_HEX = toHex(
  encode(
    encodeOrderDatumCbor(
      buildSwapExactInOrder({
        pool: { policyId: new Uint8Array([0x0a, 0x11, 0xc3]), assetName: new Uint8Array([0x0b, 0xee]) },
        aToBDirection: true,
        swapAmount: 500n,
        minimumReceive: 1n,
        cancellerScript: new Uint8Array([0xdd]),
        vaultAddress: scriptAddress(new Uint8Array([0x11])),
        maxBatcherFee: 2_000_000n,
        expiry: 1_500n,
        maxCancelTip: 500_000n,
      }),
    ),
  ),
);

const ADA = { policyId: new Uint8Array(0), assetName: new Uint8Array(0) };
const TXID_HEX = "1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef";

interface Scenario {
  name: string;
  note: string;
  spent: bigint; // ADA outflow (delta)
  txCap: bigint | null; // null = NO ADA tx-cap entry
  windowCap: bigint; // ADA window cap
  priorSpent: bigint; // prior window_spent (ADA)
  maxFee: bigint;
  fee: bigint;
  validityStart: bigint;
  validityEnd: bigint;
  paused: boolean;
}

const W_START = 1_000n;
const W_END = 2_000n;

const SCENARIOS: Scenario[] = [
  { name: "baseline_ok", note: "10 ADA spend under 50/100 caps, fee under max, validity in window", spent: 10_000_000n, txCap: 50_000_000n, windowCap: 100_000_000n, priorSpent: 0n, maxFee: 200_000n, fee: 170_000n, validityStart: W_START, validityEnd: W_END, paused: false },
  { name: "tx_cap_exceeded", note: "60 ADA spend vs 50 ADA tx cap", spent: 60_000_000n, txCap: 50_000_000n, windowCap: 100_000_000n, priorSpent: 0n, maxFee: 200_000n, fee: 170_000n, validityStart: W_START, validityEnd: W_END, paused: false },
  { name: "window_cap_exceeded", note: "40 ADA spend + 70 prior = 110 vs 100 window cap (tx cap 50 not breached)", spent: 40_000_000n, txCap: 50_000_000n, windowCap: 100_000_000n, priorSpent: 70_000_000n, maxFee: 200_000n, fee: 170_000n, validityStart: W_START, validityEnd: W_END, paused: false },
  { name: "missing_tx_cap", note: "ADA outflow with NO ADA tx-cap entry", spent: 10_000_000n, txCap: null, windowCap: 100_000_000n, priorSpent: 0n, maxFee: 200_000n, fee: 170_000n, validityStart: W_START, validityEnd: W_END, paused: false },
  { name: "missing_window_cap", note: "ADA tx cap present but NO window-cap entry", spent: 10_000_000n, txCap: 50_000_000n, windowCap: 0n, priorSpent: 0n, maxFee: 200_000n, fee: 170_000n, validityStart: W_START, validityEnd: W_END, paused: false },
  { name: "fee_over_max", note: "fee 999M vs max_fee 200k", spent: 10_000_000n, txCap: 50_000_000n, windowCap: 100_000_000n, priorSpent: 0n, maxFee: 200_000n, fee: 999_000_000n, validityStart: W_START, validityEnd: W_END, paused: false },
  { name: "paused", note: "config paused → kill switch", spent: 10_000_000n, txCap: 50_000_000n, windowCap: 100_000_000n, priorSpent: 0n, maxFee: 200_000n, fee: 170_000n, validityStart: W_START, validityEnd: W_END, paused: true },
  { name: "window_violation", note: "validity [5000,6000] outside window [1000,2000]", spent: 10_000_000n, txCap: 50_000_000n, windowCap: 100_000_000n, priorSpent: 0n, maxFee: 200_000n, fee: 170_000n, validityStart: 5_000n, validityEnd: 6_000n, paused: false },
  { name: "invariant_tx_gt_window", note: "tx cap 60 > window cap 50 (grant-time invariant re-checked at spend)", spent: 10_000_000n, txCap: 60_000_000n, windowCap: 50_000_000n, priorSpent: 0n, maxFee: 200_000n, fee: 170_000n, validityStart: W_START, validityEnd: W_END, paused: false },
  { name: "boundary_tx_cap_exact", note: "spend EXACTLY at tx cap (inclusive boundary must PASS)", spent: 50_000_000n, txCap: 50_000_000n, windowCap: 100_000_000n, priorSpent: 0n, maxFee: 200_000n, fee: 170_000n, validityStart: W_START, validityEnd: W_END, paused: false },
  { name: "boundary_window_exact", note: "prior+spend EXACTLY at window cap (inclusive boundary must PASS)", spent: 30_000_000n, txCap: 50_000_000n, windowCap: 100_000_000n, priorSpent: 70_000_000n, maxFee: 200_000n, fee: 170_000n, validityStart: W_START, validityEnd: W_END, paused: false },
  { name: "boundary_fee_exact", note: "fee EXACTLY at max_fee (inclusive boundary must PASS)", spent: 10_000_000n, txCap: 50_000_000n, windowCap: 100_000_000n, priorSpent: 0n, maxFee: 200_000n, fee: 200_000n, validityStart: W_START, validityEnd: W_END, paused: false },
  { name: "zero_outflow", note: "0 ADA outflow entry — parity probe for the historical zero-outflow divergence: the mirror SKIPS zero deltas and the chain EXCLUDES delta==0 from accounting, so both ACCEPT.", spent: 0n, txCap: 50_000_000n, windowCap: 100_000_000n, priorSpent: 0n, maxFee: 200_000n, fee: 170_000n, validityStart: W_START, validityEnd: W_END, paused: false },
  { name: "negative_outflow", note: "negative ADA outflow (continuation > input = value creation) — both must reject", spent: -1_000_000n, txCap: 50_000_000n, windowCap: 100_000_000n, priorSpent: 0n, maxFee: 200_000n, fee: 170_000n, validityStart: W_START, validityEnd: W_END, paused: false },
];

function mirrorVerdict(s: Scenario): { ok: boolean; codes: string[] } {
  const allowance: AllowanceDatum = {
    agent: new Uint8Array([0xaa]),
    vaultScript: new Uint8Array([0x11]),
    txCaps: s.txCap === null ? [] : [{ key: ADA, cap: s.txCap }],
    windowCap: s.windowCap > 0n ? [{ key: ADA, cap: s.windowCap }] : [],
    windowStart: W_START,
    windowEnd: W_END,
    windowSpent: s.priorSpent > 0n ? [{ key: ADA, cap: s.priorSpent }] : [],
    maxFee: s.maxFee,
    grants: [],
    configRef: [new Uint8Array(32), 1n],
  };
  const config: ConfigDatum = {
    owners: [new Uint8Array([0xbb])],
    threshold: 1n,
    adapters: [],
    paused: s.paused,
  };
  const findings = checkAgentSpend(allowance, config, {
    outflows: new Map([[".", s.spent]]),
    fee: s.fee,
    validityStart: s.validityStart,
    validityEnd: s.validityEnd,
  });
  return { ok: findings.length === 0, codes: findings.map((f) => f.code) };
}

const aikenBool = (b: boolean) => (b ? "True" : "False");
const aikenInt = (n: bigint) => n.toString();

function emitScenario(s: Scenario): string {
  const v = mirrorVerdict(s);
  const txCapsAiken = s.txCap === null ? "[]" : `[ada_cap(${aikenInt(s.txCap)})]`;
  const windowCapsAiken = s.windowCap > 0n ? `[ada_cap(${aikenInt(s.windowCap)})]` : "[]";
  const priorAiken = s.priorSpent > 0n ? `[ada_cap(${aikenInt(s.priorSpent)})]` : "[]";
  const contSpent = s.priorSpent + s.spent;
  const contAiken = contSpent > 0n ? `[ada_cap(${aikenInt(contSpent)})]` : "[]";
  // For negative/zero outflow the continuation value math: chain computes
  // deltas = input − continuation. To realize `spent` as the delta we set
  // continuation = input − spent. input = in_ada (100 ADA). For spent ≤ 0 the
  // continuation would exceed the input (value creation) — which is exactly
  // the negative-outflow case; build it literally so the chain sees it.
  const contValueAiken = `from_lovelace(${aikenInt(100_000_000n - s.spent)})`;
  const pausedAiken = aikenBool(s.paused);
  return `
/// ${s.name}: ${s.note}
/// mirror verdict: ${v.ok ? "OK" : v.codes.join(", ")} → expect vault_spend == ${aikenBool(v.ok)}
test diff_${s.name}() {
  let allow =
    AllowanceDatum {
      ..base_allowance(${priorAiken}, []),
      tx_caps: ${txCapsAiken},
      window_cap: ${windowCapsAiken},
    }
  let cont =
    AllowanceDatum {
      ..base_allowance(${contAiken}, []),
      tx_caps: ${txCapsAiken},
      window_cap: ${windowCapsAiken},
    }
  let cfg = ConfigDatum { ..base_config(), paused: ${pausedAiken} }
  let tx = Transaction {
    ..placeholder,
    inputs: [mk_input(vault_address(), from_lovelace(100_000_000), Some(VaultDatum.Allowance(allow)), 0)],
    reference_inputs: [mk_input(vault_address(), from_lovelace(2_000_000), Some(VaultDatum.Config(cfg)), 1)],
    outputs: [mk_output(vault_address(), ${contValueAiken}, Some(VaultDatum.Allowance(cont)))],
    extra_signatories: [agent],
    validity_range: interval.between(${aikenInt(s.validityStart)}, ${aikenInt(s.validityEnd)}),
    fee: ${aikenInt(s.fee)},
  }
  vault_spend(Some(VaultDatum.Allowance(allow)), AgentSpend, tx) == ${aikenBool(v.ok)}
}`;
}

const header = `/// DIFFERENTIAL MIRROR↔CHAIN TESTS — GENERATED FILE. DO NOT EDIT BY HAND.
///
/// Regenerate:  node --import tsx scripts/gen-differential-tests.mts
///
/// Each test builds the tx + datum for one scenario, runs the chain's
/// \`vault_spend\`, and asserts the verdict EQUALS the TS mirror's verdict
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
`;

function builderLegalityTest(): string {
  return `
// ================================================================= builder ↔ adapter legality

test builder_datum_accepted_by_adapter() {
  // The SDK's buildSwapExactInOrder output (TS-encoded CBOR below) must be
  // ACCEPTED by the adapter's placement rules — closes the builder↔adapter
  // loop (the builder is "legal by construction"; this proves it end-to-end
  // against the real validator rules, not by inspection).
  let od_hex = #"${BUILDER_ORDER_HEX}"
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
`;
}

const body = SCENARIOS.map(emitScenario).join("\n") + "\n" + builderLegalityTest();
const out = header + body + "\n";

const outPath = join(dirname(fileURLToPath(import.meta.url)), "../contracts/lib/differential.test.ak");
writeFileSync(outPath, out);
console.log(`wrote ${outPath}`);
for (const s of SCENARIOS) {
  const v = mirrorVerdict(s);
  console.log(`  ${v.ok ? "OK  " : "REJ "} ${s.name.padEnd(26)} ${v.ok ? "" : v.codes.join(",")}`);
}