#!/usr/bin/env node
/**
 * cav — the cardano-agent-vault CLI.
 *
 * Offline-first by design: every command here works WITHOUT a node, keys, or
 * network. On-chain lifecycle commands (vault create/grant/spend) land with
 * the devnet/preprod milestone (SPEC.md §14) — they are deliberately absent
 * rather than half-wired.
 *
 * Exit codes (sibling convention): 0 = pass · 1 = findings/verdict fail · 2 = tool error.
 * Every command supports --json for agents/CI.
 */

import { Command } from "commander";
import { generateKeyPairSync, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync, chmodSync } from "node:fs";
import { dirname, resolve } from "node:path";
import blake from "blakejs";

import {
  InputError,
  allowanceFromJson,
  buildSwapExactInOrder,
  checkAgentSpend,
  configFromJson,
  encode,
  encodeOrderDatumCbor,
  encodeVaultDatumCbor,
  encodeVaultRedeemerCbor,
  fromHex,
  outflowsFromJson,
  redeemerFromJson,
  scriptAddress,
  swapExactInDelta,
  toHex,
} from "cardano-agent-vault-sdk";

const EXIT_PASS = 0;
const EXIT_FINDINGS = 1;
const EXIT_ERROR = 2;

/** Single source of truth for `cav --version` (no drift vs package.json). */
function pkgVersion(): string {
  try {
    const p = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as {
      version?: string;
    };
    return p.version ?? "0.0.0";
  } catch {
    return "0.0.0";
  }
}

function fail(msg: string): never {
  process.stderr.write(`error: ${msg}\n`);
  process.exit(EXIT_ERROR);
}

function readJsonFile(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (e) {
    throw new InputError(`cannot read JSON file ${path}: ${(e as Error).message}`);
  }
}

function findBlueprint(explicit?: string): string {
  if (explicit) {
    if (!existsSync(explicit)) fail(`blueprint not found: ${explicit}`);
    return explicit;
  }
  // walk up from cwd looking for contracts/plutus.json
  let dir = process.cwd();
  for (let i = 0; i < 8; i++) {
    const candidate = resolve(dir, "contracts/plutus.json");
    if (existsSync(candidate)) return candidate;
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  fail("contracts/plutus.json not found — run `npm run contracts:build` first or pass --blueprint");
}

const program = new Command();
program
  .name("cav")
  .description("cardano-agent-vault CLI — offline-first owner/agent tooling (no keys, no network, no custody)")
  .version(pkgVersion());

// ---------------------------------------------------------------- blueprint-info

program
  .command("blueprint-info")
  .description("show compiled validator script hashes from the Aiken blueprint")
  .option("--blueprint <path>", "path to plutus.json")
  .option("--json", "machine-readable output")
  .action((opts) => {
    const path = findBlueprint(opts.blueprint);
    const bp = JSON.parse(readFileSync(path, "utf8")) as {
      preamble?: { title?: string; version?: string };
      validators?: Array<{ title: string; hash: string }>;
    };
    const validators = (bp.validators ?? []).map((v) => ({ title: v.title, hash: v.hash }));
    // dedupe spend/else pairs (same script)
    const byHash = new Map<string, string[]>();
    for (const v of validators) {
      const list = byHash.get(v.hash) ?? [];
      list.push(v.title);
      byHash.set(v.hash, list);
    }
    const out = {
      blueprint: path,
      project: bp.preamble?.title ?? null,
      version: bp.preamble?.version ?? null,
      scripts: [...byHash.entries()].map(([hash, titles]) => ({ hash, handlers: titles })),
    };
    if (opts.json) {
      process.stdout.write(JSON.stringify(out, null, 2) + "\n");
    } else {
      process.stdout.write(`blueprint: ${out.blueprint}\n`);
      process.stdout.write(`project:   ${out.project} v${out.version}\n`);
      for (const s of out.scripts) {
        process.stdout.write(`\n  ${s.handlers.join(" + ")}\n  hash: ${s.hash}\n`);
      }
    }
    process.exit(EXIT_PASS);
  });

// ---------------------------------------------------------------- keys generate

program
  .command("keys")
  .description("key tooling (ed25519; agent keys only — owner keys never pass through this CLI's storage)")
  .command("generate")
  .description("generate an ed25519 keypair for an AGENT allowance key (0600 file; never commit)")
  .option("--role <role>", "label stored with the key (agent|operator)", "agent")
  .option("--out <dir>", "output directory", ".")
  .option("--json", "machine-readable output")
  .action((opts) => {
    try {
      const { publicKey, privateKey } = generateKeyPairSync("ed25519");
      const spki = publicKey.export({ type: "spki", format: "der" }) as Buffer;
      const pkcs8 = privateKey.export({ type: "pkcs8", format: "der" }) as Buffer;
      // Ed25519 raw keys are the final 32 bytes of the DER wrappers
      const vkeyRaw = spki.subarray(spki.length - 32);
      const skeyRaw = pkcs8.subarray(pkcs8.length - 32);
      // Role becomes part of a filename — restrict to a safe charset so no
      // value can escape the output directory ("../.." etc.).
      if (!/^[A-Za-z0-9_-]{1,64}$/.test(opts.role)) {
        fail(`--role must match [A-Za-z0-9_-]{1,64}, got ${JSON.stringify(opts.role)}`);
      }
      const vkeyHash = blake.blake2b(vkeyRaw, undefined, 28); // BLAKE2b-224 (tx-doctor-verified convention)
      const outDir = resolve(opts.out);
      if (!existsSync(outDir)) mkdirSync(outDir, { recursive: true });
      const file = resolve(outDir, `cav-${opts.role}-${randomBytes(4).toString("hex")}.json`);
      const payload = {
        role: opts.role,
        algorithm: "ed25519",
        vkeyHash: toHex(vkeyHash),
        // NOTE: private material is stored for local signing convenience only.
        // File mode 0600; agents must NEVER read owner keys — this key is an
        // allowance key by design and is capped on-chain regardless.
        vkey: toHex(vkeyRaw),
        skey: toHex(skeyRaw),
        createdAt: new Date().toISOString(),
      };
      writeFileSync(file, JSON.stringify(payload, null, 2) + "\n", { mode: 0o600 });
      chmodSync(file, 0o600);
      if (opts.json) {
        process.stdout.write(JSON.stringify({ file, vkeyHash: payload.vkeyHash, role: opts.role }, null, 2) + "\n");
      } else {
        process.stdout.write(`wrote ${file} (mode 0600)\n`);
        process.stdout.write(`role:     ${opts.role}\n`);
        process.stdout.write(`vkeyHash: ${payload.vkeyHash}\n`);
      }
      process.exit(EXIT_PASS);
    } catch (e) {
      fail((e as Error).message);
    }
  });

// ---------------------------------------------------------------- check-limits

program
  .command("check-limits")
  .description("offline limit check of a proposed spend against an allowance (mirrors the on-chain rules)")
  .requiredOption("--allowance <file>", "AllowanceDatum JSON")
  .requiredOption("--config <file>", "ConfigDatum JSON")
  .option("--outflows <file>", 'JSON map {"<policyHex>.<nameHex>": "<decimal>"} — ADA key is "."')
  .option("--fee <lovelace>", "tx fee", "0")
  .option("--validity-start <n>", "tx validity lower bound (POSIX ms — same unit as the window)")
  .option("--validity-end <n>", "tx validity upper bound (POSIX ms)")
  .option("--json", "machine-readable output")
  .action((opts) => {
    try {
      const allowance = allowanceFromJson(readJsonFile(opts.allowance));
      const config = configFromJson(readJsonFile(opts.config));
      const outflows = opts.outflows
        ? outflowsFromJson(readJsonFile(opts.outflows))
        : new Map<string, bigint>();
      const fee = BigInt(opts.fee);
      const start = opts.validityStart !== undefined ? BigInt(opts.validityStart) : allowance.windowStart;
      const end = opts.validityEnd !== undefined ? BigInt(opts.validityEnd) : allowance.windowEnd;
      const findings = checkAgentSpend(allowance, config, {
        outflows,
        fee,
        validityStart: start,
        validityEnd: end,
      });
      const result = { ok: findings.length === 0, findings };
      if (opts.json) {
        process.stdout.write(JSON.stringify(result, null, 2) + "\n");
      } else if (findings.length === 0) {
        process.stdout.write("OK — proposal passes all offline limit checks\n");
      } else {
        process.stdout.write(`REJECTED — ${findings.length} finding(s):\n`);
        for (const f of findings) process.stdout.write(`  [${f.code}] ${f.message}\n`);
      }
      process.exit(findings.length === 0 ? EXIT_PASS : EXIT_FINDINGS);
    } catch (e) {
      fail(e instanceof InputError || e instanceof Error ? (e as Error).message : String(e));
    }
  });

// ---------------------------------------------------------------- build-order

program
  .command("build-order")
  .description("build a Slice-1-legal Minswap SwapExactIn order datum (offline; prints CBOR hex + summary)")
  .requiredOption("--pool-policy <hex>", "pool lp_asset policy id")
  .requiredOption("--pool-name <hex>", "pool lp_asset name")
  .option("--amount <n>", "exact swap-in amount (omit with --all)")
  .option("--all", "swap all carried amount (SAOAll)")
  .option("--min-receive <n>", "minimum receive (default: computed via AMM formula when reserves given)")
  .option("--reserves-in <n>", "pool reserve of the input asset (enables formula-computed minimum_receive)")
  .option("--reserves-out <n>", "pool reserve of the output asset")
  .option("--fee-num <n>", "pool fee numerator", "30")
  .option("--fee-den <n>", "pool fee denominator (10000 = 0.3%)", "10000")
  .option("--direction <a2b|b2a>", "swap direction (a2b = input asset A → output B)", "a2b")
  .requiredOption("--canceller <hex>", "adapter script hash (order canceller = OAMWithdrawScript)")
  .requiredOption("--vault-script <hex>", "vault script hash (success+refund receiver)")
  .requiredOption("--max-batcher-fee <n>", "max batcher fee (lovelace)")
  .requiredOption("--expiry <n>", "order expiry bound (POSIX ms — same unit as validity)")
  .requiredOption("--max-tip <n>", "max expired-cancel tip")
  .option("--json", "machine-readable output")
  .action((opts) => {
    try {
      if (!opts.all && opts.amount === undefined) fail("provide --amount <n> or --all");
      if (opts.direction !== "a2b" && opts.direction !== "b2a") {
        fail(`--direction must be a2b or b2a, got ${JSON.stringify(opts.direction)}`);
      }
      const pool = { policyId: fromHex(opts.poolPolicy), assetName: fromHex(opts.poolName) };
      const swapAmount = opts.all ? null : BigInt(opts.amount);
      let minimumReceive = opts.minReceive !== undefined ? BigInt(opts.minReceive) : 0n;
      let formulaUsed = false;
      if (
        opts.minReceive === undefined &&
        opts.reservesIn !== undefined &&
        opts.reservesOut !== undefined &&
        swapAmount !== null
      ) {
        minimumReceive = swapExactInDelta(
          BigInt(opts.reservesIn),
          BigInt(opts.reservesOut),
          BigInt(opts.feeNum),
          BigInt(opts.feeDen),
          swapAmount,
        );
        formulaUsed = true;
      }
      if (minimumReceive === 0n && !formulaUsed) {
        // E4 residual surfaced, not hidden: a zero floor means no slippage bound.
        process.stderr.write(
          "warning: minimum_receive = 0 — the order carries NO slippage floor (threat E4); " +
            "pass --min-receive or --reserves-in/--reserves-out to bound it\n",
        );
      }
      const order = buildSwapExactInOrder({
        pool,
        aToBDirection: opts.direction === "a2b",
        swapAmount,
        minimumReceive,
        cancellerScript: fromHex(opts.canceller),
        vaultAddress: scriptAddress(fromHex(opts.vaultScript)),
        maxBatcherFee: BigInt(opts.maxBatcherFee),
        expiry: BigInt(opts.expiry),
        maxCancelTip: BigInt(opts.maxTip),
      });
      const hex = toHex(encode(encodeOrderDatumCbor(order)));
      const result = {
        ok: true,
        datumHex: hex,
        datumBytes: hex.length / 2,
        minimumReceive: minimumReceive.toString(),
        minimumReceiveFromFormula: formulaUsed,
        summary: {
          pool: `${opts.poolPolicy}.${opts.poolName}`,
          direction: opts.direction,
          swapAmount: opts.all ? "ALL" : swapAmount!.toString(),
          canceller: `OAMWithdrawScript(${opts.canceller})`,
          receivers: `vault(${opts.vaultScript})`,
          maxBatcherFee: opts.maxBatcherFee,
          expiry: opts.expiry,
          maxTip: opts.maxTip,
          killable: true,
        },
      };
      if (opts.json) {
        process.stdout.write(JSON.stringify(result, null, 2) + "\n");
      } else {
        process.stdout.write(`order datum (${result.datumBytes} bytes CBOR):\n  ${hex}\n\n`);
        process.stdout.write(JSON.stringify(result.summary, null, 2) + "\n");
        if (formulaUsed) process.stdout.write(`\nminimum_receive computed from AMM formula: ${minimumReceive}\n`);
      }
      process.exit(EXIT_PASS);
    } catch (e) {
      fail((e as Error).message);
    }
  });

// ---------------------------------------------------------------- encode-datum

program
  .command("encode-datum")
  .description("encode a datum/redeemer JSON fixture to CBOR hex (Aiken convention — wire-vector proven)")
  .requiredOption("--type <type>", "allowance | config | redeemer")
  .requiredOption("--file <path>", "JSON fixture")
  .option("--json", "machine-readable output")
  .action((opts) => {
    try {
      const json = readJsonFile(opts.file);
      let hex: string;
      let kind: string;
      if (opts.type === "allowance") {
        const a = allowanceFromJson(json);
        hex = toHex(encode(encodeVaultDatumCbor({ kind: "Allowance", allowance: a })));
        kind = "VaultDatum.Allowance";
      } else if (opts.type === "config") {
        const c = configFromJson(json);
        hex = toHex(encode(encodeVaultDatumCbor({ kind: "Config", config: c })));
        kind = "VaultDatum.Config";
      } else if (opts.type === "redeemer") {
        const r = redeemerFromJson(json);
        hex = toHex(encode(encodeVaultRedeemerCbor(r)));
        kind = "VaultRedeemer";
      } else {
        fail(`unknown --type ${opts.type} (allowance|config|redeemer)`);
      }
      if (opts.json) {
        process.stdout.write(JSON.stringify({ kind, hex, bytes: hex.length / 2 }, null, 2) + "\n");
      } else {
        process.stdout.write(`${kind} (${hex.length / 2} bytes):\n${hex}\n`);
      }
      process.exit(EXIT_PASS);
    } catch (e) {
      fail((e as Error).message);
    }
  });

program.parseAsync(process.argv).catch((e) => {
  process.stderr.write(`error: ${(e as Error).message}\n`);
  process.exit(EXIT_ERROR);
});