/**
 * Offline limit validation — the TypeScript mirror of the vault's agent-path
 * rules (contracts/lib/vault_logic.ak, SPEC.md §18.2). Pure functions: no
 * chain access, no I/O. Agents/CI check a proposed spend BEFORE building it;
 * the on-chain validator remains the only enforcer (this is advisory + UX).
 *
 * Rule parity is deliberate: every finding code here maps 1:1 to a validator
 * rejection, so an offline "ok" never contradicts an on-chain accept.
 */

import { fromHex } from "./cbor.js";
import { AllowanceDatum, AssetCap, AssetKey, ConfigDatum, assetKeyHex, isAdaKey } from "./types.js";

export interface LimitFinding {
  code: string;
  message: string;
}

export interface SpendProposal {
  /**
   * Net outflow from the allowance input per asset (input − continuation),
   * keyed by `assetKeyHex` (ADA = ".."). Mirrors the validator's
   * spent = input − continuing accounting.
   */
  outflows: ReadonlyMap<string, bigint>;
  /** Tx fee in lovelace. */
  fee: bigint;
  /** Tx validity bounds — **POSIX milliseconds**, the same unit as the
   *  allowance window (OQ-3 resolved: Plutus V3 scripts see tx.validity_range
   *  in POSIX ms; the tx body's slot bounds are converted by the ledger). */
  validityStart: bigint;
  validityEnd: bigint;
}

const ADA_HEX = assetKeyHex({ policyId: new Uint8Array(0), assetName: new Uint8Array(0) });

function capIndex(caps: AssetCap[]): Map<string, bigint> {
  const m = new Map<string, bigint>();
  for (const c of caps) m.set(assetKeyHex(c.key), c.cap);
  return m;
}

/**
 * Full offline rule matrix for an AgentSpend-style proposal.
 * Returns [] when every check passes (the on-chain validator may still
 * reject on tx-shape grounds this module does not model — e.g. continuation
 * datum equality, order/trigger structure).
 */
export function checkAgentSpend(
  allowance: AllowanceDatum,
  config: ConfigDatum,
  proposal: SpendProposal,
): LimitFinding[] {
  const findings: LimitFinding[] = [];

  if (config.paused) {
    findings.push({ code: "PAUSED", message: "vault config is paused — AgentSpend denied" });
  }

  if (allowance.windowStart >= allowance.windowEnd) {
    findings.push({
      code: "WINDOW_MALFORMED",
      message: `allowance window malformed: start ${allowance.windowStart} >= end ${allowance.windowEnd}`,
    });
  } else if (
    proposal.validityStart < allowance.windowStart ||
    proposal.validityEnd > allowance.windowEnd
  ) {
    findings.push({
      code: "WINDOW_VIOLATION",
      message:
        `tx validity [${proposal.validityStart}, ${proposal.validityEnd}] not inside allowance window ` +
        `[${allowance.windowStart}, ${allowance.windowEnd}]`,
    });
  }

  if (proposal.fee > allowance.maxFee) {
    findings.push({
      code: "FEE_CAP",
      message: `fee ${proposal.fee} exceeds max_fee ${allowance.maxFee}`,
    });
  }

  // Grant-time invariant: every tx cap must be covered by a window cap.
  const windowCaps = capIndex(allowance.windowCap);
  for (const cap of allowance.txCaps) {
    const hex = assetKeyHex(cap.key);
    const w = windowCaps.get(hex);
    if (w === undefined) {
      findings.push({
        code: "INVARIANT_MISSING_WINDOW_CAP",
        message: `tx cap for ${hex} has no window-cap entry`,
      });
    } else if (cap.cap > w) {
      findings.push({
        code: "INVARIANT_TX_GT_WINDOW",
        message: `tx cap ${cap.cap} for ${hex} exceeds window cap ${w}`,
      });
    }
  }

  // Per-asset outflow checks (missing entry = deny, mirrors the validator).
  const txCaps = capIndex(allowance.txCaps);
  const spentIndex = capIndex(allowance.windowSpent);
  for (const [hex, delta] of proposal.outflows) {
    // Negative delta = continuation exceeds input = value creation → the
    // validator's no_creation check rejects it (finding maps 1:1).
    if (delta < 0n) {
      findings.push({ code: "NONPOSITIVE_OUTFLOW", message: `outflow for ${hex} must not be negative (${delta})` });
      continue;
    }
    // Zero delta = no outflow for this asset → the validator EXCLUDES it from
    // the deltas (no cap entry needed) and accepts. Flagging it would violate
    // the mirror's "findings map 1:1 to validator rejections" contract
    // (found by the differential mirror↔chain test, diff_zero_outflow).
    if (delta === 0n) continue;
    const txCap = txCaps.get(hex);
    if (txCap === undefined) {
      findings.push({
        code: hex === ADA_HEX ? "ADA_CAP_MISSING" : "CAP_MISSING",
        message:
          hex === ADA_HEX
            ? "ADA outflow with NO ADA cap entry — denied (Gendo rule: no lovelace cap → reject)"
            : `no tx-cap entry for asset ${hex}`,
      });
      continue;
    }
    if (delta > txCap) {
      findings.push({
        code: "TX_CAP_EXCEEDED",
        message: `outflow ${delta} for ${hex} exceeds tx cap ${txCap}`,
      });
    }
    const windowCap = windowCaps.get(hex);
    if (windowCap === undefined) {
      findings.push({ code: "WINDOW_CAP_MISSING", message: `no window-cap entry for asset ${hex}` });
    } else {
      const already = spentIndex.get(hex) ?? 0n;
      if (already + delta > windowCap) {
        findings.push({
          code: "WINDOW_CAP_EXCEEDED",
          message: `window total ${already} + ${delta} exceeds window cap ${windowCap} for ${hex}`,
        });
      }
    }
  }

  return findings;
}

/**
 * Projected window_spent after the proposal — the datum state the
 * continuation output MUST carry (validator computes the same merge).
 * Entries: existing spent + deltas (per asset), zero-deltas dropped.
 */
export function projectedWindowSpent(
  allowance: AllowanceDatum,
  outflows: ReadonlyMap<string, bigint>,
): AssetCap[] {
  const result = new Map<string, { key: AssetKey; cap: bigint }>();
  for (const c of allowance.windowSpent) result.set(assetKeyHex(c.key), { key: c.key, cap: c.cap });
  for (const [hex, delta] of outflows) {
    if (delta <= 0n) continue;
    const existing = result.get(hex);
    if (existing) {
      existing.cap += delta;
    } else {
      // Reconstruct the key from the hex ("policy.asset")
      const [p, n] = hex.split(".");
      result.set(hex, {
        key: { policyId: fromHex(p ?? ""), assetName: fromHex(n ?? "") },
        cap: delta,
      });
    }
  }
  return [...result.values()].map(({ key, cap }) => ({ key, cap }));
}

/** Convenience: is this outflow key the ADA convention? */
export function isAdaHex(hex: string): boolean {
  return hex === ADA_HEX || isAdaKey({ policyId: fromHex(hex.split(".")[0] ?? ""), assetName: fromHex(hex.split(".")[1] ?? "") });
}