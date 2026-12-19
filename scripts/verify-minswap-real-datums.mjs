#!/usr/bin/env node
/**
 * OQ-2 real-datum verification — re-runnable audit evidence.
 *
 * Proves the frozen-release Minswap V2 mirror (contracts/lib/minswap_types.ak
 * @ c3293ad, mirrored in sdk/src/minswap.ts) against REAL on-chain order
 * datums:
 *
 *   1. collect datum hashes from the Minswap order-script credential
 *      (Koios /credential_utxos — payment credentials in hex, no bech32 needed)
 *   2. fetch their raw CBOR (Koios /datum_info `bytes`; chunked under Koios's
 *      5120-byte body cap, 429 backoff)
 *   3. decode every datum with the SDK mirror (decodeOrderDatum)
 *   4. PASS CRITERIA (fail-closed contract):
 *        - every successfully decoded datum RE-ENCODES BYTE-IDENTICAL
 *          (canonical encoder == real-world bytes)
 *        - every rejected datum throws a clean Error (never a silent
 *          mis-decode, never a TypeError/RangeError leak)
 *        - at least one datum decoded
 *      Structurally foreign datums (older Minswap versions / non-order objects
 *      sharing the credential) are EXPECTED to be rejected — counted, not failed.
 *
 * Usage:
 *   node --import tsx scripts/verify-minswap-real-datums.mjs                # live mainnet
 *   node --import tsx scripts/verify-minswap-real-datums.mjs --network preprod
 *   node --import tsx scripts/verify-minswap-real-datums.mjs --credential <56-hex>
 *   node --import tsx scripts/verify-minswap-real-datums.mjs --datums f.json  # offline {hash:hex} or [hex]
 *   add --json for machine-readable output
 *
 * Exit codes (project convention): 0 = pass · 1 = fail · 2 = tool error.
 */

import { readFileSync } from "node:fs";
import { decodeOrderDatum, encodeOrderDatumCbor, encode, toHex, fromHex } from "../sdk/src/index.js";

// Minswap V2 order-script payment credentials (28-byte hex).
// mainnet: official minswap/minswap-dex-v2 README (frozen release c3293ad).
// preprod: computed from the official preprod deployment tx (8c98f053…#0)
//          reference script via blake2b-224(0x03 || compiledCode) — the
//          formula verified in docs/VERIFIED_API_FACTS.md.
const KNOWN_CREDENTIALS = {
  mainnet: "c3e28c36c3447315ba5a56f33da6a6ddc1770a876a8d9f0cb3a97c4c",
  preprod: "228254b163be9bb595f4f2485cd9bdefd554d3b2e8fe8d13c98fab6fb2",
};

const KOIOS_BASES = {
  mainnet: "https://api.koios.rest/api/v1",
  preprod: "https://preprod.koios.rest/api/v1",
  preview: "https://preview.koios.rest/api/v1",
};

const DATUM_INFO_BATCH = 60; // 60 × 64-hex + JSON overhead < Koios's 5120-byte cap
const TIMEOUT_MS = 15_000;

async function koiosPost(network, path, body) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await fetch(`${KOIOS_BASES[network]}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (res.ok) return res.json();
    if (res.status === 429) {
      await new Promise((r) => setTimeout(r, 2000 * 2 ** attempt));
      continue;
    }
    const text = await res.text().catch(() => "");
    throw new Error(`Koios ${path} -> HTTP ${res.status}: ${text.slice(0, 120)}`);
  }
  throw new Error(`Koios ${path} -> rate-limited after retries`);
}

/** Koios datum_info occasionally wraps `bytes` in an indefinite-length bytestring
 *  (5f … ff) — a transport artifact, never valid Plutus Data. Unwrap for decoding. */
function unwrapIfIndefiniteBytes(hex) {
  const raw = Buffer.from(hex, "hex");
  if (raw.length === 0 || raw[0] !== 0x5f) return { hex, unwrapped: false };
  let pos = 1;
  const chunks = [];
  while (raw[pos] !== 0xff) {
    const head = raw[pos];
    if ((head >> 5) !== 2) throw new Error("bad indefinite-bytes chunk");
    const ai = head & 0x1f;
    let n;
    if (ai < 24) { n = ai; pos += 1; }
    else if (ai === 24) { n = raw[pos + 1]; pos += 2; }
    else if (ai === 25) { n = raw.readUInt16BE(pos + 1); pos += 3; }
    else if (ai === 26) { n = raw.readUInt32BE(pos + 1); pos += 5; }
    else throw new Error("unsupported chunk length");
    chunks.push(raw.subarray(pos, pos + n));
    pos += n;
  }
  return { hex: Buffer.concat(chunks).toString("hex"), unwrapped: true };
}

async function collectLive(network, credential) {
  const utxos = await koiosPost(network, "/credential_utxos", { _payment_credentials: [credential] });
  const hashes = [...new Set((utxos ?? []).map((r) => r.datum_hash).filter(Boolean))];
  const datums = new Map();
  for (let i = 0; i < hashes.length; i += DATUM_INFO_BATCH) {
    const batch = hashes.slice(i, i + DATUM_INFO_BATCH);
    const rows = await koiosPost(network, "/datum_info", { _datum_hashes: batch });
    for (const r of rows ?? []) if (r && r.datum_hash && r.bytes) datums.set(r.datum_hash, r.bytes);
    await new Promise((r) => setTimeout(r, 1000)); // public-tier courtesy
  }
  return { datums, source: `${network} live (credential ${credential.slice(0, 12)}…)` };
}

function collectOffline(path) {
  const parsed = JSON.parse(readFileSync(path, "utf8"));
  const datums = new Map();
  if (Array.isArray(parsed)) {
    parsed.forEach((hex, i) => datums.set(`offline#${i}`, hex));
  } else {
    for (const [k, v] of Object.entries(parsed)) datums.set(k, v);
  }
  return { datums, source: `offline file ${path}` };
}

function verify(datums) {
  const report = {
    total: datums.size,
    decoded: 0,
    rejectedFailClosed: 0,
    unstableReEncode: 0,
    unexpectedThrows: 0,
    koiosUnwrapped: 0,
    steps: {},
    cancellers: {},
    expirySome: 0,
    expiryNone: 0,
    rejectionClasses: {},
  };
  for (const [, hexIn] of datums) {
    const { hex, unwrapped } = unwrapIfIndefiniteBytes(hexIn);
    if (unwrapped) report.koiosUnwrapped++;
    let od;
    try {
      od = decodeOrderDatum(fromHex(hex));
    } catch (e) {
      const clean = e instanceof Error && !(e instanceof TypeError) && !(e instanceof RangeError);
      if (clean) {
        report.rejectedFailClosed++;
        const cls = String(e.message).slice(0, 60);
        report.rejectionClasses[cls] = (report.rejectionClasses[cls] ?? 0) + 1;
      } else {
        report.unexpectedThrows++;
      }
      continue;
    }
    report.decoded++;
    const step = od.step.kind;
    report.steps[step] = (report.steps[step] ?? 0) + 1;
    const canc = od.canceller.kind;
    report.cancellers[canc] = (report.cancellers[canc] ?? 0) + 1;
    if (od.expirySettingOpt) report.expirySome++;
    else report.expiryNone++;
    const reHex = toHex(encode(encodeOrderDatumCbor(od)));
    if (reHex !== hex) report.unstableReEncode++;
  }
  return report;
}

// ---------------------------------------------------------------- entry

const argv = process.argv.slice(2);
const getOpt = (name) => {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : undefined;
};
const jsonOut = argv.includes("--json");
const network = getOpt("--network") ?? "mainnet";
if (!(network in KOIOS_BASES)) {
  process.stderr.write(`error: --network must be one of ${Object.keys(KOIOS_BASES).join("|")}\n`);
  process.exit(2);
}
const credential = getOpt("--credential") ?? KNOWN_CREDENTIALS[network];
if (!/^[0-9a-f]{56}$/.test(credential)) {
  process.stderr.write("error: --credential must be a 56-hex-char (28-byte) payment credential\n");
  process.exit(2);
}

try {
  const datumsFile = getOpt("--datums");
  const { datums, source } = datumsFile ? collectOffline(datumsFile) : await collectLive(network, credential);
  const report = verify(datums);
  report.source = source;
  const pass = report.decoded > 0 && report.unstableReEncode === 0 && report.unexpectedThrows === 0;
  if (jsonOut) {
    process.stdout.write(JSON.stringify({ pass, ...report }, null, 2) + "\n");
  } else {
    process.stdout.write(`OQ-2 real-datum verification — ${source}\n`);
    process.stdout.write(`  datums:             ${report.total}\n`);
    process.stdout.write(`  decoded OK:         ${report.decoded}\n`);
    process.stdout.write(`  rejected (fail-closed; expected for foreign datums): ${report.rejectedFailClosed}\n`);
    process.stdout.write(`  koios-unwrapped:    ${report.koiosUnwrapped}\n`);
    process.stdout.write(`  UNSTABLE re-encode: ${report.unstableReEncode}  (must be 0)\n`);
    process.stdout.write(`  unexpected throws:  ${report.unexpectedThrows}  (must be 0)\n`);
    process.stdout.write(`  step variants:      ${JSON.stringify(report.steps)}\n`);
    process.stdout.write(`  cancellers:         ${JSON.stringify(report.cancellers)}\n`);
    process.stdout.write(`  expiry some/none:   ${report.expirySome}/${report.expiryNone}\n`);
    if (Object.keys(report.rejectionClasses).length) {
      process.stdout.write("  rejection classes:\n");
      for (const [cls, n] of Object.entries(report.rejectionClasses)) process.stdout.write(`    ${n}x ${cls}\n`);
    }
    process.stdout.write(`  VERDICT: ${pass ? "PASS — canonical encoder + fail-closed decoder on real data" : "FAIL"}\n`);
  }
  process.exit(pass ? 0 : 1);
} catch (e) {
  process.stderr.write(`error: ${e.message}\n`);
  process.exit(2);
}