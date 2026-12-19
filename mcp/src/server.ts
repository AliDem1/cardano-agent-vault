/**
 * cardano-agent-vault MCP server (stdio, local).
 *
 * Gives any MCP-speaking agent (Claude Code, Cursor, LM Studio, …) the
 * OFFLINE surfaces of the vault: blueprint info, limit checks, order
 * building, datum encoding.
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

import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";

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

const TOOLS = [
  {
    name: "cav_blueprint_info",
    description:
      "Compiled validator script hashes (vault + Minswap adapter) from the Aiken blueprint. Read-only, offline.",
    inputSchema: {
      type: "object",
      properties: { blueprintPath: { type: "string", description: "Optional path to plutus.json" } },
    },
  },
  {
    name: "cav_check_limits",
    description:
      "Offline limit check of a proposed spend against an allowance (mirrors the on-chain rules). Returns findings; empty = pass. Advisory only — the validator is the enforcer.",
    inputSchema: {
      type: "object",
      properties: {
        allowance: { type: "object", description: "AllowanceDatum JSON (hex bytes, decimal strings)" },
        config: { type: "object", description: "ConfigDatum JSON" },
        outflows: {
          type: "object",
          description: 'Map {"<policyHex>.<nameHex>": "<decimal>"} — ADA key is "."',
        },
        fee: { type: "string", description: "Tx fee (lovelace, decimal string)" },
        validityStart: { type: "string" },
        validityEnd: { type: "string" },
      },
      required: ["allowance", "config"],
    },
  },
  {
    name: "cav_build_order",
    description:
      "Build a Slice-1-legal Minswap SwapExactIn order datum (offline). Returns CBOR hex + human summary + formula-computed minimum_receive when reserves are given.",
    inputSchema: {
      type: "object",
      properties: {
        poolPolicy: { type: "string" },
        poolName: { type: "string" },
        amount: { type: "string", description: "Exact swap-in amount (decimal string); omit with useAll" },
        useAll: { type: "boolean" },
        minReceive: { type: "string" },
        reservesIn: { type: "string" },
        reservesOut: { type: "string" },
        feeNum: { type: "string", description: "Pool fee numerator (default 30)" },
        feeDen: { type: "string", description: "Pool fee denominator (default 10000)" },
        direction: { type: "string", enum: ["a2b", "b2a"], description: "Default a2b" },
        canceller: { type: "string", description: "Adapter script hash (hex)" },
        vaultScript: { type: "string", description: "Vault script hash (hex)" },
        maxBatcherFee: { type: "string" },
        expiry: { type: "string" },
        maxTip: { type: "string" },
      },
      required: ["poolPolicy", "poolName", "canceller", "vaultScript", "maxBatcherFee", "expiry", "maxTip"],
    },
  },
  {
    name: "cav_encode_datum",
    description:
      "Encode a datum/redeemer JSON fixture to CBOR hex (Aiken convention — wire-vector proven against the on-chain deserializer).",
    inputSchema: {
      type: "object",
      properties: {
        type: { type: "string", enum: ["allowance", "config", "redeemer"] },
        json: { type: "object" },
      },
      required: ["type", "json"],
    },
  },
] as const;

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

export function createServer(): Server {
  const server = new Server(
    { name: "cardano-agent-vault", version: pkgVersion() },
    { capabilities: { tools: {} } },
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: [...TOOLS] }));

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const { name, arguments: args } = request.params;
    const a = (args ?? {}) as Record<string, string | boolean | object | undefined>;
    try {
      if (name === "cav_blueprint_info") {
        const path = findBlueprint(typeof a.blueprintPath === "string" ? a.blueprintPath : undefined);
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
      }

      if (name === "cav_check_limits") {
        const allowance = allowanceFromJson(a.allowance);
        const config = configFromJson(a.config);
        const outflows = a.outflows ? outflowsFromJson(a.outflows) : new Map<string, bigint>();
        const fee = a.fee !== undefined ? BigInt(String(a.fee)) : 0n;
        const start = a.validityStart !== undefined ? BigInt(String(a.validityStart)) : allowance.windowStart;
        const end = a.validityEnd !== undefined ? BigInt(String(a.validityEnd)) : allowance.windowEnd;
        const findings = checkAgentSpend(allowance, config, {
          outflows,
          fee,
          validityStart: start,
          validityEnd: end,
        });
        return json({ ok: findings.length === 0, findings });
      }

      if (name === "cav_build_order") {
        const s = (k: string): string | undefined => (a[k] !== undefined ? String(a[k]) : undefined);
        const useAll = a.useAll === true;
        const amount = s("amount");
        if (!useAll && amount === undefined) throw new InputError("provide amount or useAll:true");
        let minimumReceive = s("minReceive") !== undefined ? BigInt(s("minReceive")!) : 0n;
        let formulaUsed = false;
        if (
          s("minReceive") === undefined &&
          s("reservesIn") !== undefined &&
          s("reservesOut") !== undefined &&
          !useAll
        ) {
          minimumReceive = swapExactInDelta(
            BigInt(s("reservesIn")!),
            BigInt(s("reservesOut")!),
            BigInt(s("feeNum") ?? "30"),
            BigInt(s("feeDen") ?? "10000"),
            BigInt(amount!),
          );
          formulaUsed = true;
        }
        const direction = s("direction") ?? "a2b";
        if (direction !== "a2b" && direction !== "b2a") {
          throw new InputError(`direction: expected a2b|b2a, got ${JSON.stringify(direction)}`);
        }
        const order = buildSwapExactInOrder({
          pool: { policyId: fromHex(s("poolPolicy")!), assetName: fromHex(s("poolName")!) },
          aToBDirection: direction === "a2b",
          swapAmount: useAll ? null : BigInt(amount!),
          minimumReceive,
          cancellerScript: fromHex(s("canceller")!),
          vaultAddress: scriptAddress(fromHex(s("vaultScript")!)),
          maxBatcherFee: BigInt(s("maxBatcherFee")!),
          expiry: BigInt(s("expiry")!),
          maxCancelTip: BigInt(s("maxTip")!),
        });
        const hex = toHex(encode(encodeOrderDatumCbor(order)));
        return json({
          ok: true,
          datumHex: hex,
          datumBytes: hex.length / 2,
          minimumReceive: minimumReceive.toString(),
          minimumReceiveFromFormula: formulaUsed,
        });
      }

      if (name === "cav_encode_datum") {
        const type = String(a.type);
        const j = a.json;
        if (type === "allowance") {
          const hex = toHex(encode(encodeVaultDatumCbor({ kind: "Allowance", allowance: allowanceFromJson(j) })));
          return json({ kind: "VaultDatum.Allowance", hex, bytes: hex.length / 2 });
        }
        if (type === "config") {
          const hex = toHex(encode(encodeVaultDatumCbor({ kind: "Config", config: configFromJson(j) })));
          return json({ kind: "VaultDatum.Config", hex, bytes: hex.length / 2 });
        }
        if (type === "redeemer") {
          const hex = toHex(encode(encodeVaultRedeemerCbor(redeemerFromJson(j))));
          return json({ kind: "VaultRedeemer", hex, bytes: hex.length / 2 });
        }
        throw new InputError(`unknown type ${type} (allowance|config|redeemer)`);
      }

      throw new InputError(`unknown tool ${name}`);
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      return {
        content: [{ type: "text", text: JSON.stringify({ ok: false, error: message }) }],
        isError: true,
      };
    }
  });

  return server;
}

function json(obj: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(obj, null, 2) }] };
}

// Start with stdio when run directly.
const invokedDirectly = process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1]);
if (invokedDirectly) {
  const server = createServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);
}