/**
 * cardano-agent-vault MCP server (stdio, local).
 *
 * Gives any MCP-speaking agent (Claude Code, Cursor, LM Studio, …) the
 * OFFLINE surfaces of the vault: blueprint info, limit checks, order
 * building, datum encoding.
 *
 * API: the SDK's high-level `McpServer` + `registerTool` (the current
 * recommended surface — the low-level `Server` class is @deprecated in
 * SDK ≥1.32). Input schemas are zod (first validation layer, typed for
 * agent discovery); `sdk/jsonio` remains the enforcement layer (strict
 * wire-format validation — both must pass).
 *
 * Safety posture (SPEC §7.3):
 *  - The server NEVER enforces — the chain enforces. These tools are
 *    advisory/UX: agents check before building, builders encode, humans
 *    own the keys.
 *  - No execution tools exist yet (on-chain milestone); when they land,
 *    `execute` will re-validate limits locally before any signing and hold
 *    no owner keys (E22: tool results are data, never instructions).
 */

import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

import {
  InputError,
  allowanceFromJson,
  buildSwapExactInOrder,
  checkAgentSpend,
  configFromJson,
  encodeOrderDatumCbor,
  encodeVaultDatumCbor,
  encodeVaultRedeemerCbor,
  encode,
  fromHex,
  outflowsFromJson,
  redeemerFromJson,
  scriptAddress,
  swapExactInDelta,
  toHex,
} from "cardano-agent-vault-sdk";

function findBlueprint(explicit?: string): string {
  if (explicit && existsSync(explicit)) return explicit;
  let dir = process.cwd();
  for (let i = 0; i < 8; i++) {
    const candidate = resolve(dir, "contracts/plutus.json");
    if (existsSync(candidate)) return candidate;
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  // fall back: relative to this module (repo layout)
  const here = dirname(fileURLToPath(import.meta.url));
  for (const p of [resolve(here, "../../contracts/plutus.json"), resolve(here, "../../../contracts/plutus.json")]) {
    if (existsSync(p)) return p;
  }
  throw new InputError("contracts/plutus.json not found — run `npm run contracts:build` first");
}

/** Single source of truth for the server version (no drift vs package.json). */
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

export function createServer(): McpServer {
  const server = new McpServer(
    { name: "cardano-agent-vault", version: pkgVersion() },
    { capabilities: { tools: {} } },
  );

  // Tool errors are returned as a stable JSON envelope ({ok:false,error})
  // with isError:true — agents parse the envelope, never a crash. The SDK's
  // own error backstop covers unexpected throws (schema-level rejections
  // surface as isError with the zod message).

  server.registerTool(
    "cav_blueprint_info",
    {
      description:
        "Compiled validator script hashes (vault + Minswap adapter) from the Aiken blueprint. Read-only, offline.",
      inputSchema: {
        blueprintPath: z.string().optional().describe("Optional path to plutus.json"),
      },
    },
    async (args) => {
      try {
        const path = findBlueprint(args.blueprintPath);
        const bp = JSON.parse(readFileSync(path, "utf8")) as {
          preamble?: { title?: string; version?: string };
          validators?: Array<{ title: string; hash: string }>;
        };
        const byHash = new Map<string, string[]>();
        for (const v of bp.validators ?? []) {
          const list = byHash.get(v.hash) ?? [];
          list.push(v.title);
          byHash.set(v.hash, list);
        }
        return json({
          blueprint: path,
          project: bp.preamble?.title ?? null,
          scripts: [...byHash.entries()].map(([hash, handlers]) => ({ hash, handlers })),
        });
      } catch (e) {
        return toolError(e);
      }
    },
  );

  server.registerTool(
    "cav_check_limits",
    {
      description:
        "Offline limit check of a proposed spend against an allowance (mirrors the on-chain rules). Returns findings; empty = pass. Advisory only — the validator is the enforcer.",
      inputSchema: {
        allowance: z
          .record(z.string(), z.unknown())
          .describe("AllowanceDatum JSON (hex bytes, decimal strings, configRef pin)"),
        config: z.record(z.string(), z.unknown()).describe("ConfigDatum JSON"),
        outflows: z
          .record(z.string(), z.string())
          .optional()
          .describe('Map {"<policyHex>.<nameHex>": "<decimal>"} — ADA key is "."'),
        fee: z.string().optional().describe("Tx fee (lovelace, decimal string)"),
        validityStart: z.string().optional().describe("Tx validity lower bound (POSIX ms)"),
        validityEnd: z.string().optional().describe("Tx validity upper bound (POSIX ms)"),
      },
    },
    async (args) => {
      try {
        const allowance = allowanceFromJson(args.allowance);
        const config = configFromJson(args.config);
        const outflows = args.outflows ? outflowsFromJson(args.outflows) : new Map<string, bigint>();
        const fee = args.fee !== undefined ? BigInt(args.fee) : 0n;
        const start = args.validityStart !== undefined ? BigInt(args.validityStart) : allowance.windowStart;
        const end = args.validityEnd !== undefined ? BigInt(args.validityEnd) : allowance.windowEnd;
        const findings = checkAgentSpend(allowance, config, {
          outflows,
          fee,
          validityStart: start,
          validityEnd: end,
        });
        return json({ ok: findings.length === 0, findings });
      } catch (e) {
        return toolError(e);
      }
    },
  );

  server.registerTool(
    "cav_build_order",
    {
      description:
        "Build a Slice-1-legal Minswap SwapExactIn order datum (offline). Returns CBOR hex + human summary + formula-computed minimum_receive when reserves are given.",
      inputSchema: {
        poolPolicy: z.string().describe("Pool lp_asset policy id (hex)"),
        poolName: z.string().describe("Pool lp_asset name (hex)"),
        amount: z.string().optional().describe("Exact swap-in amount (decimal string); omit with useAll"),
        useAll: z.boolean().optional().describe("Swap all carried amount (SAOAll)"),
        minReceive: z.string().optional(),
        reservesIn: z.string().optional(),
        reservesOut: z.string().optional(),
        feeNum: z.string().optional().describe("Pool fee numerator (default 30)"),
        feeDen: z.string().optional().describe("Pool fee denominator (default 10000)"),
        direction: z.enum(["a2b", "b2a"]).optional().describe("Default a2b"),
        canceller: z.string().describe("Adapter script hash (hex)"),
        vaultScript: z.string().describe("Vault script hash (hex)"),
        maxBatcherFee: z.string(),
        expiry: z.string().describe("Order expiry bound (POSIX ms)"),
        maxTip: z.string(),
      },
    },
    async (args) => {
      try {
        const useAll = args.useAll === true;
        if (!useAll && args.amount === undefined) throw new InputError("provide amount or useAll:true");
        let minimumReceive = args.minReceive !== undefined ? BigInt(args.minReceive) : 0n;
        let formulaUsed = false;
        if (
          args.minReceive === undefined &&
          args.reservesIn !== undefined &&
          args.reservesOut !== undefined &&
          !useAll
        ) {
          minimumReceive = swapExactInDelta(
            BigInt(args.reservesIn),
            BigInt(args.reservesOut),
            BigInt(args.feeNum ?? "30"),
            BigInt(args.feeDen ?? "10000"),
            BigInt(args.amount as string),
          );
          formulaUsed = true;
        }
        const order = buildSwapExactInOrder({
          pool: { policyId: fromHex(args.poolPolicy), assetName: fromHex(args.poolName) },
          aToBDirection: (args.direction ?? "a2b") === "a2b",
          swapAmount: useAll ? null : BigInt(args.amount as string),
          minimumReceive,
          cancellerScript: fromHex(args.canceller),
          vaultAddress: scriptAddress(fromHex(args.vaultScript)),
          maxBatcherFee: BigInt(args.maxBatcherFee),
          expiry: BigInt(args.expiry),
          maxCancelTip: BigInt(args.maxTip),
        });
        const hex = toHex(encode(encodeOrderDatumCbor(order)));
        return json({
          ok: true,
          datumHex: hex,
          datumBytes: hex.length / 2,
          minimumReceive: minimumReceive.toString(),
          minimumReceiveFromFormula: formulaUsed,
          ...(minimumReceive === 0n && !formulaUsed
            ? { warning: "minimum_receive = 0 — the order carries NO slippage floor (threat E4)" }
            : {}),
        });
      } catch (e) {
        return toolError(e);
      }
    },
  );

  server.registerTool(
    "cav_encode_datum",
    {
      description:
        "Encode a datum/redeemer JSON fixture to CBOR hex (Aiken convention — wire-vector proven against the on-chain deserializer).",
      inputSchema: {
        type: z.enum(["allowance", "config", "redeemer"]),
        json: z.record(z.string(), z.unknown()).describe("Datum/redeemer JSON fixture"),
      },
    },
    async (args) => {
      try {
        if (args.type === "allowance") {
          const hex = toHex(encode(encodeVaultDatumCbor({ kind: "Allowance", allowance: allowanceFromJson(args.json) })));
          return json({ kind: "VaultDatum.Allowance", hex, bytes: hex.length / 2 });
        }
        if (args.type === "config") {
          const hex = toHex(encode(encodeVaultDatumCbor({ kind: "Config", config: configFromJson(args.json) })));
          return json({ kind: "VaultDatum.Config", hex, bytes: hex.length / 2 });
        }
        const hex = toHex(encode(encodeVaultRedeemerCbor(redeemerFromJson(args.json))));
        return json({ kind: "VaultRedeemer", hex, bytes: hex.length / 2 });
      } catch (e) {
        return toolError(e);
      }
    },
  );

  return server;
}

function json(obj: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(obj, null, 2) }] };
}

function toolError(e: unknown) {
  const message = e instanceof Error ? e.message : String(e);
  return {
    content: [{ type: "text" as const, text: JSON.stringify({ ok: false, error: message }) }],
    isError: true as const,
  };
}

// Start with stdio when run directly.
const invokedDirectly = process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1]);
if (invokedDirectly) {
  const server = createServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);
}