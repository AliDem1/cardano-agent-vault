/**
 * Minswap V2 mirror types, order builder, and AMM math.
 *
 * Wire-schema source of truth: `minswap/minswap-dex-v2` @ c3293ad (v2.0.0
 * official release; repo verified frozen 2026-12-19), file
 * `lib/amm_dex_v2/types.ak`. Field/variant ORDER is the wire format.
 *
 * Encoding convention: Aiken — INCLUDING the Option inversion
 * (Some=Constr(0,[x]), None=Constr(1,[])); Minswap V2 is written in Aiken,
 * so their order datums follow the same convention (docs/VERIFIED_API_FACTS.md).
 *
 * ⚠ OQ-2 GATE: structural verification against REAL order datums (preprod /
 * mainnet example txs) is mandatory before preprod use.
 */

import {
  Cbor,
  cBool,
  cBytes,
  cConstr,
  cInt,
  cList,
  cOption,
  decode,
} from "./cbor.js";
import { AssetKey, assetKeyHex } from "./types.js";

// ---------------------------------------------------------------- addresses

export type MPaymentCredential =
  | { kind: "VerificationKey"; hash: Uint8Array }
  | { kind: "Script"; hash: Uint8Array };

export type MStakeCredential =
  | null // None (Aiken convention)
  | { kind: "Inline"; credential: MPaymentCredential }
  | { kind: "Pointer"; slot: bigint; txIndex: bigint; certIndex: bigint };

export interface MAddress {
  payment: MPaymentCredential;
  stake: MStakeCredential;
}

/** The vault/adapter canonical address shape: script payment, no delegation. */
export function scriptAddress(hash: Uint8Array): MAddress {
  return { payment: { kind: "Script", hash }, stake: null };
}

function encCred(c: MPaymentCredential): Cbor {
  return c.kind === "VerificationKey"
    ? cConstr(0, [cBytes(c.hash)])
    : cConstr(1, [cBytes(c.hash)]);
}

export function encodeAddressCbor(a: MAddress): Cbor {
  const stake =
    a.stake === null
      ? cOption(null)
      : a.stake.kind === "Inline"
        ? cOption(cConstr(0, [encCred(a.stake.credential)]))
        : cOption(
            cConstr(1, [cInt(a.stake.slot), cInt(a.stake.txIndex), cInt(a.stake.certIndex)]),
          );
  return cConstr(0, [encCred(a.payment), stake]);
}

function decCred(c: Cbor): MPaymentCredential {
  const { alt, fields } = constrOf(c);
  if (fields.length !== 1) throw new Error("Credential: bad shape");
  const hash = fields[0];
  if (hash.t !== "bytes") throw new Error("Credential hash must be bytes");
  if (alt === 0) return { kind: "VerificationKey", hash: hash.v };
  if (alt === 1) return { kind: "Script", hash: hash.v };
  throw new Error(`Credential: unknown alternative ${alt}`);
}

export function decodeAddressCbor(c: Cbor): MAddress {
  const { alt, fields } = constrOf(c);
  if (alt !== 0 || fields.length !== 2) throw new Error("Address: bad shape");
  const payment = decCred(fields[0]);
  // stake: Aiken Option — Some=Constr(0,[x]), None=Constr(1,[])
  const stakeC = constrOf(fields[1]);
  let stake: MStakeCredential = null;
  if (stakeC.alt === 0 && stakeC.fields.length === 1) {
    const inner = constrOf(stakeC.fields[0]);
    if (inner.alt === 0 && inner.fields.length === 1) {
      stake = { kind: "Inline", credential: decCred(inner.fields[0]) };
    } else if (inner.alt === 1 && inner.fields.length === 3) {
      stake = {
        kind: "Pointer",
        slot: intOf(inner.fields[0]),
        txIndex: intOf(inner.fields[1]),
        certIndex: intOf(inner.fields[2]),
      };
    } else throw new Error("StakeCredential: bad shape");
  } else if (!(stakeC.alt === 1 && stakeC.fields.length === 0)) {
    throw new Error("Option<StakeCredential>: bad shape");
  }
  return { payment, stake };
}

// ---------------------------------------------------------------- mirror types

export type MOam =
  | { kind: "OAMSignature"; pubKeyHash: Uint8Array }
  | { kind: "OAMSpendScript"; scriptHash: Uint8Array }
  | { kind: "OAMWithdrawScript"; scriptHash: Uint8Array }
  | { kind: "OAMMintScript"; scriptHash: Uint8Array };

export type MExtraOrderDatum =
  | { kind: "EODNoDatum" }
  | { kind: "EODDatumHash"; hash: Uint8Array }
  | { kind: "EODInlineDatum"; hash: Uint8Array };

export type MSwapAmountOption =
  | { kind: "SAOSpecificAmount"; swapAmount: bigint }
  | { kind: "SAOAll"; deductedAmount: bigint };

export type MDepositAmountOption =
  | { kind: "DAOSpecificAmount"; a: bigint; b: bigint }
  | { kind: "DAOAll"; deductedA: bigint; deductedB: bigint };

export type MWithdrawAmountOption =
  | { kind: "WAOSpecificAmount"; lpAmount: bigint }
  | { kind: "WAOAll"; deductedLp: bigint };

export interface MSwapRouting {
  lpAsset: AssetKey;
  aToBDirection: boolean;
}

export type MOrderStep =
  | { kind: "SwapExactIn"; aToBDirection: boolean; swapAmountOption: MSwapAmountOption; minimumReceive: bigint; killable: boolean }
  | { kind: "StopLoss"; aToBDirection: boolean; swapAmountOption: MSwapAmountOption; stopLossReceive: bigint }
  | { kind: "OCO"; aToBDirection: boolean; swapAmountOption: MSwapAmountOption; minimumReceive: bigint; stopLossReceive: bigint; killable: boolean }
  | { kind: "SwapExactOut"; aToBDirection: boolean; maximumSwapAmountOption: MSwapAmountOption; expectedReceive: bigint; killable: boolean }
  | { kind: "Deposit"; depositAmountOption: MDepositAmountOption; minimumLp: bigint; killable: boolean }
  | { kind: "Withdraw"; withdrawalAmountOption: MWithdrawAmountOption; minimumAssetA: bigint; minimumAssetB: bigint; killable: boolean }
  | { kind: "ZapOut"; aToBDirection: boolean; withdrawalAmountOption: MWithdrawAmountOption; minimumReceive: bigint; killable: boolean }
  | {
      kind: "PartialSwap"; aToBDirection: boolean; totalSwapAmount: bigint;
      ioRatioNumerator: bigint; ioRatioDenominator: bigint; hops: bigint;
      minimumSwapAmountRequired: bigint; maxBatcherFeeEachTime: bigint;
    }
  | { kind: "WithdrawImbalance"; withdrawalAmountOption: MWithdrawAmountOption; ratioAssetA: bigint; ratioAssetB: bigint; minimumAssetA: bigint; killable: boolean }
  | { kind: "SwapMultiRouting"; routings: MSwapRouting[]; swapAmountOption: MSwapAmountOption; minimumReceive: bigint }
  | { kind: "Donation" };

export interface MOrderDatum {
  canceller: MOam;
  refundReceiver: MAddress;
  refundReceiverDatum: MExtraOrderDatum;
  successReceiver: MAddress;
  successReceiverDatum: MExtraOrderDatum;
  lpAsset: AssetKey;
  step: MOrderStep;
  maxBatcherFee: bigint;
  /** Some((expiry, maxTip)) — Aiken Option of a tuple (tuple = CBOR list). */
  expirySettingOpt: [bigint, bigint] | null;
}

// ---------------------------------------------------------------- encoders

const encOam = (o: MOam): Cbor => {
  switch (o.kind) {
    case "OAMSignature": return cConstr(0, [cBytes(o.pubKeyHash)]);
    case "OAMSpendScript": return cConstr(1, [cBytes(o.scriptHash)]);
    case "OAMWithdrawScript": return cConstr(2, [cBytes(o.scriptHash)]);
    case "OAMMintScript": return cConstr(3, [cBytes(o.scriptHash)]);
  }
};

const encEod = (e: MExtraOrderDatum): Cbor => {
  switch (e.kind) {
    case "EODNoDatum": return cConstr(0, []);
    case "EODDatumHash": return cConstr(1, [cBytes(e.hash)]);
    case "EODInlineDatum": return cConstr(2, [cBytes(e.hash)]);
  }
};

const encSwapAmountOption = (o: MSwapAmountOption): Cbor =>
  o.kind === "SAOSpecificAmount"
    ? cConstr(0, [cInt(o.swapAmount)])
    : cConstr(1, [cInt(o.deductedAmount)]);

const encDepositAmountOption = (o: MDepositAmountOption): Cbor =>
  o.kind === "DAOSpecificAmount"
    ? cConstr(0, [cInt(o.a), cInt(o.b)])
    : cConstr(1, [cInt(o.deductedA), cInt(o.deductedB)]);

const encWithdrawAmountOption = (o: MWithdrawAmountOption): Cbor =>
  o.kind === "WAOSpecificAmount"
    ? cConstr(0, [cInt(o.lpAmount)])
    : cConstr(1, [cInt(o.deductedLp)]);

const encRouting = (r: MSwapRouting): Cbor =>
  cConstr(0, [
    cConstr(0, [cBytes(r.lpAsset.policyId), cBytes(r.lpAsset.assetName)]),
    cBool(r.aToBDirection),
  ]);

export function encOrderStepCbor(s: MOrderStep): Cbor {
  switch (s.kind) {
    case "SwapExactIn":
      return cConstr(0, [cBool(s.aToBDirection), encSwapAmountOption(s.swapAmountOption), cInt(s.minimumReceive), cBool(s.killable)]);
    case "StopLoss":
      return cConstr(1, [cBool(s.aToBDirection), encSwapAmountOption(s.swapAmountOption), cInt(s.stopLossReceive)]);
    case "OCO":
      return cConstr(2, [cBool(s.aToBDirection), encSwapAmountOption(s.swapAmountOption), cInt(s.minimumReceive), cInt(s.stopLossReceive), cBool(s.killable)]);
    case "SwapExactOut":
      return cConstr(3, [cBool(s.aToBDirection), encSwapAmountOption(s.maximumSwapAmountOption), cInt(s.expectedReceive), cBool(s.killable)]);
    case "Deposit":
      return cConstr(4, [encDepositAmountOption(s.depositAmountOption), cInt(s.minimumLp), cBool(s.killable)]);
    case "Withdraw":
      return cConstr(5, [encWithdrawAmountOption(s.withdrawalAmountOption), cInt(s.minimumAssetA), cInt(s.minimumAssetB), cBool(s.killable)]);
    case "ZapOut":
      return cConstr(6, [cBool(s.aToBDirection), encWithdrawAmountOption(s.withdrawalAmountOption), cInt(s.minimumReceive), cBool(s.killable)]);
    case "PartialSwap":
      return cConstr(7, [
        cBool(s.aToBDirection), cInt(s.totalSwapAmount), cInt(s.ioRatioNumerator),
        cInt(s.ioRatioDenominator), cInt(s.hops), cInt(s.minimumSwapAmountRequired),
        cInt(s.maxBatcherFeeEachTime),
      ]);
    case "WithdrawImbalance":
      return cConstr(8, [encWithdrawAmountOption(s.withdrawalAmountOption), cInt(s.ratioAssetA), cInt(s.ratioAssetB), cInt(s.minimumAssetA), cBool(s.killable)]);
    case "SwapMultiRouting":
      return cConstr(9, [cList(s.routings.map(encRouting)), encSwapAmountOption(s.swapAmountOption), cInt(s.minimumReceive)]);
    case "Donation":
      return cConstr(10, []);
  }
}

export function encodeOrderDatumCbor(od: MOrderDatum): Cbor {
  return cConstr(0, [
    encOam(od.canceller),
    encodeAddressCbor(od.refundReceiver),
    encEod(od.refundReceiverDatum),
    encodeAddressCbor(od.successReceiver),
    encEod(od.successReceiverDatum),
    cConstr(0, [cBytes(od.lpAsset.policyId), cBytes(od.lpAsset.assetName)]),
    encOrderStepCbor(od.step),
    cInt(od.maxBatcherFee),
    od.expirySettingOpt === null
      ? cOption(null)
      : cOption(cList([cInt(od.expirySettingOpt[0]), cInt(od.expirySettingOpt[1])])),
  ]);
}

// ---------------------------------------------------------------- decoders

function constrOf(c: Cbor): { alt: number; fields: Cbor[] } {
  if (c.t !== "tag") throw new Error("expected constr");
  let alt: number;
  if (c.tag >= 121 && c.tag <= 127) alt = c.tag - 121;
  else if (c.tag >= 1280) alt = c.tag - 1280 + 7;
  else throw new Error(`not a constr tag: ${c.tag}`);
  if (c.content.t !== "list") throw new Error("constr content must be list");
  return { alt, fields: c.content.items };
}

function intOf(c: Cbor): bigint {
  if (c.t !== "int") throw new Error("expected int");
  return c.v;
}

function bytesOf(c: Cbor): Uint8Array {
  if (c.t !== "bytes") throw new Error("expected bytes");
  return c.v;
}

/** Plutus Data Bool = Constr: False = Constr(0,[]), True = Constr(1,[]). */
function boolOf(c: Cbor): boolean {
  const { alt, fields } = constrOf(c);
  if (fields.length !== 0) throw new Error("bool: Constr must have no fields");
  if (alt === 0) return false;
  if (alt === 1) return true;
  throw new Error(`bool: unexpected alternative ${alt}`);
}

function listOf(c: Cbor): Cbor[] {
  if (c.t !== "list") throw new Error("expected list");
  return c.items;
}

function decOam(c: Cbor): MOam {
  const { alt, fields } = constrOf(c);
  if (fields.length !== 1) throw new Error("OAM: bad shape");
  const h = bytesOf(fields[0]);
  if (alt === 0) return { kind: "OAMSignature", pubKeyHash: h };
  if (alt === 1) return { kind: "OAMSpendScript", scriptHash: h };
  if (alt === 2) return { kind: "OAMWithdrawScript", scriptHash: h };
  if (alt === 3) return { kind: "OAMMintScript", scriptHash: h };
  throw new Error(`OAM: unknown alternative ${alt}`);
}

function decEod(c: Cbor): MExtraOrderDatum {
  const { alt, fields } = constrOf(c);
  if (alt === 0 && fields.length === 0) return { kind: "EODNoDatum" };
  if ((alt === 1 || alt === 2) && fields.length === 1) {
    const h = bytesOf(fields[0]);
    return alt === 1 ? { kind: "EODDatumHash", hash: h } : { kind: "EODInlineDatum", hash: h };
  }
  throw new Error("ExtraOrderDatum: bad shape");
}

function decSwapAmountOption(c: Cbor): MSwapAmountOption {
  const { alt, fields } = constrOf(c);
  if (alt === 0 && fields.length === 1) return { kind: "SAOSpecificAmount", swapAmount: intOf(fields[0]) };
  if (alt === 1 && fields.length === 1) return { kind: "SAOAll", deductedAmount: intOf(fields[0]) };
  throw new Error("SwapAmountOption: bad shape");
}

function decDepositAmountOption(c: Cbor): MDepositAmountOption {
  const { alt, fields } = constrOf(c);
  if (alt === 0 && fields.length === 2) return { kind: "DAOSpecificAmount", a: intOf(fields[0]), b: intOf(fields[1]) };
  if (alt === 1 && fields.length === 2) return { kind: "DAOAll", deductedA: intOf(fields[0]), deductedB: intOf(fields[1]) };
  throw new Error("DepositAmountOption: bad shape");
}

function decWithdrawAmountOption(c: Cbor): MWithdrawAmountOption {
  const { alt, fields } = constrOf(c);
  if (alt === 0 && fields.length === 1) return { kind: "WAOSpecificAmount", lpAmount: intOf(fields[0]) };
  if (alt === 1 && fields.length === 1) return { kind: "WAOAll", deductedLp: intOf(fields[0]) };
  throw new Error("WithdrawAmountOption: bad shape");
}

function decRouting(c: Cbor): MSwapRouting {
  const { alt, fields } = constrOf(c);
  if (alt !== 0 || fields.length !== 2) throw new Error("SwapRouting: bad shape");
  const asset = constrOf(fields[0]);
  if (asset.alt !== 0 || asset.fields.length !== 2) throw new Error("SwapRouting.lpAsset: bad shape");
  return {
    lpAsset: { policyId: bytesOf(asset.fields[0]), assetName: bytesOf(asset.fields[1]) },
    aToBDirection: boolOf(fields[1]),
  };
}

export function decOrderStepCbor(c: Cbor): MOrderStep {
  const { alt, fields } = constrOf(c);
  switch (alt) {
    case 0:
      if (fields.length !== 4) throw new Error("SwapExactIn: bad shape");
      return { kind: "SwapExactIn", aToBDirection: boolOf(fields[0]), swapAmountOption: decSwapAmountOption(fields[1]), minimumReceive: intOf(fields[2]), killable: boolOf(fields[3]) };
    case 1:
      if (fields.length !== 3) throw new Error("StopLoss: bad shape");
      return { kind: "StopLoss", aToBDirection: boolOf(fields[0]), swapAmountOption: decSwapAmountOption(fields[1]), stopLossReceive: intOf(fields[2]) };
    case 2:
      if (fields.length !== 5) throw new Error("OCO: bad shape");
      return { kind: "OCO", aToBDirection: boolOf(fields[0]), swapAmountOption: decSwapAmountOption(fields[1]), minimumReceive: intOf(fields[2]), stopLossReceive: intOf(fields[3]), killable: boolOf(fields[4]) };
    case 3:
      if (fields.length !== 4) throw new Error("SwapExactOut: bad shape");
      return { kind: "SwapExactOut", aToBDirection: boolOf(fields[0]), maximumSwapAmountOption: decSwapAmountOption(fields[1]), expectedReceive: intOf(fields[2]), killable: boolOf(fields[3]) };
    case 4:
      if (fields.length !== 3) throw new Error("Deposit: bad shape");
      return { kind: "Deposit", depositAmountOption: decDepositAmountOption(fields[0]), minimumLp: intOf(fields[1]), killable: boolOf(fields[2]) };
    case 5:
      if (fields.length !== 4) throw new Error("Withdraw: bad shape");
      return { kind: "Withdraw", withdrawalAmountOption: decWithdrawAmountOption(fields[0]), minimumAssetA: intOf(fields[1]), minimumAssetB: intOf(fields[2]), killable: boolOf(fields[3]) };
    case 6:
      if (fields.length !== 4) throw new Error("ZapOut: bad shape");
      return { kind: "ZapOut", aToBDirection: boolOf(fields[0]), withdrawalAmountOption: decWithdrawAmountOption(fields[1]), minimumReceive: intOf(fields[2]), killable: boolOf(fields[3]) };
    case 7:
      if (fields.length !== 7) throw new Error("PartialSwap: bad shape");
      return {
        kind: "PartialSwap", aToBDirection: boolOf(fields[0]), totalSwapAmount: intOf(fields[1]),
        ioRatioNumerator: intOf(fields[2]), ioRatioDenominator: intOf(fields[3]), hops: intOf(fields[4]),
        minimumSwapAmountRequired: intOf(fields[5]), maxBatcherFeeEachTime: intOf(fields[6]),
      };
    case 8:
      if (fields.length !== 5) throw new Error("WithdrawImbalance: bad shape");
      return { kind: "WithdrawImbalance", withdrawalAmountOption: decWithdrawAmountOption(fields[0]), ratioAssetA: intOf(fields[1]), ratioAssetB: intOf(fields[2]), minimumAssetA: intOf(fields[3]), killable: boolOf(fields[4]) };
    case 9:
      if (fields.length !== 3) throw new Error("SwapMultiRouting: bad shape");
      return { kind: "SwapMultiRouting", routings: listOf(fields[0]).map(decRouting), swapAmountOption: decSwapAmountOption(fields[1]), minimumReceive: intOf(fields[2]) };
    case 10:
      if (fields.length !== 0) throw new Error("Donation: bad shape");
      return { kind: "Donation" };
    default:
      throw new Error(`OrderStep: unknown alternative ${alt}`);
  }
}

export function decodeOrderDatumCbor(c: Cbor): MOrderDatum {
  const { alt, fields } = constrOf(c);
  if (alt !== 0 || fields.length !== 9) throw new Error("OrderDatum: bad shape");
  // expiry: Aiken Option — Some(pair)=Constr(0,[list[t,tip]]), None=Constr(1,[])
  let expirySettingOpt: [bigint, bigint] | null = null;
  const expC = constrOf(fields[8]);
  if (expC.alt === 1 && expC.fields.length === 0) {
    expirySettingOpt = null;
  } else if (expC.alt === 0 && expC.fields.length === 1) {
    const pair = listOf(expC.fields[0]);
    if (pair.length !== 2) throw new Error("expiry tuple: bad shape");
    expirySettingOpt = [intOf(pair[0]), intOf(pair[1])];
  } else {
    throw new Error("expiry_setting_opt: bad shape");
  }
  const lp = constrOf(fields[5]);
  if (lp.alt !== 0 || lp.fields.length !== 2) throw new Error("OrderDatum.lpAsset: bad shape");
  return {
    canceller: decOam(fields[0]),
    refundReceiver: decodeAddressCbor(fields[1]),
    refundReceiverDatum: decEod(fields[2]),
    successReceiver: decodeAddressCbor(fields[3]),
    successReceiverDatum: decEod(fields[4]),
    lpAsset: { policyId: bytesOf(lp.fields[0]), assetName: bytesOf(lp.fields[1]) },
    step: decOrderStepCbor(fields[6]),
    maxBatcherFee: intOf(fields[7]),
    expirySettingOpt,
  };
}

// ---------------------------------------------------------------- builder

export interface BuildSwapExactInParams {
  /** Target pool (lp_asset). */
  pool: AssetKey;
  /** True = swap asset A → B. */
  aToBDirection: boolean;
  /** Exact input amount; null → SAOAll (swap everything carried). */
  swapAmount: bigint | null;
  /** Minimum output (computed via swapExactInDelta or set as a floor). */
  minimumReceive: bigint;
  /** Default true — the vault rules REQUIRE killable orders. */
  killable?: boolean;
  /** Adapter script hash (order canceller = OAMWithdrawScript). */
  cancellerScript: Uint8Array;
  /** Vault canonical address — success AND refund receiver. */
  vaultAddress: MAddress;
  maxBatcherFee: bigint;
  /** Absolute expiry upper bound (same unit as tx validity). */
  expiry: bigint;
  maxCancelTip: bigint;
}

/** Builds a Slice-1-legal SwapExactIn order datum (all 8 adapter rules respected by construction). */
export function buildSwapExactInOrder(p: BuildSwapExactInParams): MOrderDatum {
  if (p.swapAmount !== null && p.swapAmount <= 0n) throw new Error("swapAmount must be positive");
  return {
    canceller: { kind: "OAMWithdrawScript", scriptHash: p.cancellerScript },
    refundReceiver: p.vaultAddress,
    refundReceiverDatum: { kind: "EODNoDatum" },
    successReceiver: p.vaultAddress,
    successReceiverDatum: { kind: "EODNoDatum" },
    lpAsset: p.pool,
    step: {
      kind: "SwapExactIn",
      aToBDirection: p.aToBDirection,
      swapAmountOption:
        p.swapAmount === null
          ? { kind: "SAOAll", deductedAmount: 0n }
          : { kind: "SAOSpecificAmount", swapAmount: p.swapAmount },
      minimumReceive: p.minimumReceive,
      killable: p.killable ?? true,
    },
    maxBatcherFee: p.maxBatcherFee,
    expirySettingOpt: [p.expiry, p.maxCancelTip],
  };
}

// ---------------------------------------------------------------- AMM math

/**
 * Constant-product SwapExactIn output (Minswap formula.md §1):
 *   Δy = (fd−fn)·Δx·y0 / (x0·fd + (fd−fn)·Δx)
 * Integer floor division — conservative for `minimum_receive` planning.
 * `feeNum/feeDen` = the pool's trading fee (e.g. 30/10000 = 0.3%).
 */
export function swapExactInDelta(
  reserveIn: bigint,
  reserveOut: bigint,
  feeNum: bigint,
  feeDen: bigint,
  deltaIn: bigint,
): bigint {
  if (reserveIn <= 0n || reserveOut <= 0n) throw new Error("reserves must be positive");
  if (deltaIn <= 0n) throw new Error("deltaIn must be positive");
  if (feeNum < 0n || feeDen <= 0n || feeNum >= feeDen) throw new Error("invalid fee");
  const fdn = feeDen - feeNum;
  const num = fdn * deltaIn * reserveOut;
  const den = reserveIn * feeDen + fdn * deltaIn;
  return num / den;
}

/** Display helper: asset key as "policy.name" hex. */
export function orderPoolLabel(od: MOrderDatum): string {
  return assetKeyHex(od.lpAsset);
}

/** Decode a full order datum from CBOR bytes. */
export function decodeOrderDatum(bytes: Uint8Array): MOrderDatum {
  return decodeOrderDatumCbor(decode(bytes));
}