/**
 * DCA bot — offline planner (examples/dca-bot).
 *
 * Runs the full offline pipeline per tick:
 *   limits check → AMM-formula minimum_receive → order datum → CBOR hex.
 * No network, no keys, no funds. Execution lands with the on-chain milestone.
 *
 * Usage: node --import tsx examples/dca-bot/plan-bot.mjs [--ticks 3]
 */

import {
  buildSwapExactInOrder,
  checkAgentSpend,
  encodeOrderDatumCbor,
  encode,
  fromHex,
  scriptAddress,
  swapExactInDelta,
  toHex,
} from "../../sdk/src/index.js";

// ---------------------------------------------------------------- fixture config
// (In production these come from the owner's vault: blueprint script hashes,
//  on-chain allowance datum, live pool reserves via a provider.)

const AGENT = fromHex("aa");
const VAULT_SCRIPT = fromHex("11");
const ADAPTER_SCRIPT = fromHex("dd");
const ORDER_SCRIPT = fromHex("ee");
const POOL = { policyId: fromHex("0a11c3"), assetName: fromHex("0bee") }; // stand-in pool

const allowance = {
  agent: AGENT,
  vaultScript: VAULT_SCRIPT,
  txCaps: [{ key: { policyId: new Uint8Array(0), assetName: new Uint8Array(0) }, cap: 20_000_000n }], // 20 ADA/tx
  windowCap: [{ key: { policyId: new Uint8Array(0), assetName: new Uint8Array(0) }, cap: 60_000_000n }], // 60 ADA/window
  windowStart: 1_000n, // POSIX ms (OQ-3: Plutus V3 validity_range units) —
  windowEnd: 2_000n, //   tiny fixture values; real windows are epoch-ms
  windowSpent: [],
  maxFee: 200_000n,
  grants: [
    {
      adapterScript: ADAPTER_SCRIPT,
      pools: [POOL],
      steps: [0], // SwapExactIn only
      maxBatcherFee: 2_000_000n,
      maxOrderTtl: 10_000n,
      maxCancelTip: 1_000_000n,
    },
  ],
  configRef: [fromHex("1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef"), 1n], // E30 pin
};

const config = {
  owners: [fromHex("bb")],
  threshold: 1n,
  adapters: [{ adapterScript: ADAPTER_SCRIPT, orderScript: ORDER_SCRIPT }],
  paused: false,
};

// Stand-in pool reserves (in production: read via provider + formula inputs).
const RESERVES_IN = 500_000_000_000n; // ADA side
const RESERVES_OUT = 250_000_000_000_000n; // token side
const FEE_NUM = 30n;
const FEE_DEN = 10_000n;
const TICK_AMOUNT = 10_000_000n; // 10 ADA per tick

// ---------------------------------------------------------------- the loop

const ticks = Number(process.argv.includes("--ticks") ? process.argv[process.argv.indexOf("--ticks") + 1] : 3);
const ADA_HEX = ".";

for (let tick = 1; tick <= ticks; tick++) {
  // 1. projected window spend so far (turnover budget: spent never decreases)
  const windowSpent = [
    {
      key: { policyId: new Uint8Array(0), assetName: new Uint8Array(0) },
      cap: TICK_AMOUNT * BigInt(tick - 1),
    },
  ];
  const a = { ...allowance, windowSpent };

  // 2. offline limit check — the agent NEVER attempts an out-of-bounds tx
  const findings = checkAgentSpend(a, config, {
    outflows: new Map([[ADA_HEX, TICK_AMOUNT + 200_000n]]), // amount + fee
    fee: 200_000n,
    validityStart: a.windowStart,
    validityEnd: a.windowStart + 500n,
  });

  console.log(`\n=== tick ${tick} ===`);
  if (findings.length > 0) {
    console.log("REFUSED by offline limits (would be rejected on-chain too):");
    for (const f of findings) console.log(`  [${f.code}] ${f.message}`);
    continue;
  }
  console.log("limits: OK");

  // 3. AMM formula → conservative minimum_receive
  const minReceive = swapExactInDelta(RESERVES_IN, RESERVES_OUT, FEE_NUM, FEE_DEN, TICK_AMOUNT);
  console.log(`minimum_receive (formula): ${minReceive}`);

  // 4. build the order datum (Slice-1-legal by construction)
  const order = buildSwapExactInOrder({
    pool: POOL,
    aToBDirection: true,
    swapAmount: TICK_AMOUNT,
    minimumReceive: minReceive,
    cancellerScript: ADAPTER_SCRIPT,
    vaultAddress: scriptAddress(VAULT_SCRIPT),
    maxBatcherFee: 2_000_000n,
    expiry: a.windowStart + 500n,
    maxCancelTip: 1_000_000n,
  });
  const hex = toHex(encode(encodeOrderDatumCbor(order)));
  console.log(`order datum: ${hex.length / 2} bytes CBOR`);
  console.log(`  ${hex.slice(0, 64)}${hex.length > 64 ? "…" : ""}`);

  // 5. [on-chain milestone] submit via the agent allowance key; the vault
  //    validator + Minswap adapter re-check everything regardless.
  console.log("submit: pending on-chain milestone (SPEC §14)");
}

console.log("\nplan complete — no keys touched, no network used, no funds moved.");