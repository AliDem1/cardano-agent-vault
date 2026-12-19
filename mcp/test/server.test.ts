import assert from "node:assert/strict";
import { test } from "node:test";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";

import { createServer } from "../src/server.js";

const CONFIG = {
  owners: ["bb"],
  threshold: "1",
  adapters: [{ adapterScript: "dd", orderScript: "ee" }],
  paused: false,
};

const ALLOWANCE = {
  agent: "aa",
  vaultScript: "11",
  txCaps: [{ key: { policyId: "", assetName: "" }, cap: "50000000" }],
  windowCap: [{ key: { policyId: "", assetName: "" }, cap: "100000000" }],
  windowStart: "1000",
  windowEnd: "2000",
  windowSpent: [],
  maxFee: "200000",
  grants: [],
  configRef: ["1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef", "1"],
};

async function connectedClient(): Promise<Client> {
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const server = createServer();
  await server.connect(serverTransport);
  const client = new Client({ name: "test-client", version: "0.0.0" });
  await client.connect(clientTransport);
  return client;
}

function textOf(result: unknown): Record<string, unknown> {
  // Accept the rich callTool result shape (content is a union incl. annotations/_meta);
  // narrow internally rather than over-constraining the parameter type.
  const content = (result as { content?: Array<{ type?: string; text?: string }> }).content;
  const text = content?.find((c) => c.type === "text")?.text ?? "{}";
  return JSON.parse(text) as Record<string, unknown>;
}

test("handshake + tool list", async () => {
  const client = await connectedClient();
  const tools = await client.listTools();
  const names = tools.tools.map((t) => t.name);
  assert.ok(names.includes("cav_check_limits"));
  assert.ok(names.includes("cav_build_order"));
  assert.ok(names.includes("cav_encode_datum"));
  assert.ok(names.includes("cav_blueprint_info"));
  await client.close();
});

test("check_limits: valid proposal → ok:true, no findings", async () => {
  const client = await connectedClient();
  const res = await client.callTool({
    name: "cav_check_limits",
    arguments: {
      allowance: ALLOWANCE,
      config: CONFIG,
      outflows: { ".": "10000000" },
      fee: "170000",
    },
  });
  assert.notEqual(res.isError, true);
  const out = textOf(res);
  assert.equal(out.ok, true);
  assert.deepEqual(out.findings, []);
  await client.close();
});

test("check_limits: over cap → findings, not isError (verdict, not tool failure)", async () => {
  const client = await connectedClient();
  const res = await client.callTool({
    name: "cav_check_limits",
    arguments: { allowance: ALLOWANCE, config: CONFIG, outflows: { ".": "90000000" } },
  });
  assert.notEqual(res.isError, true);
  const out = textOf(res);
  assert.equal(out.ok, false);
  const codes = (out.findings as Array<{ code: string }>).map((f) => f.code);
  assert.ok(codes.includes("TX_CAP_EXCEEDED"));
  await client.close();
});

test("build_order: formula minimum_receive", async () => {
  const client = await connectedClient();
  const res = await client.callTool({
    name: "cav_build_order",
    arguments: {
      poolPolicy: "0a11c3",
      poolName: "0bee",
      amount: "100",
      reservesIn: "1000",
      reservesOut: "2000",
      feeNum: "30",
      feeDen: "10000",
      canceller: "dd",
      vaultScript: "11",
      maxBatcherFee: "2000000",
      expiry: "1500",
      maxTip: "500000",
    },
  });
  assert.notEqual(res.isError, true);
  const out = textOf(res);
  assert.equal(out.ok, true);
  assert.equal(out.minimumReceive, "181");
  assert.equal(out.minimumReceiveFromFormula, true);
  assert.ok((out.datumHex as string).startsWith("d879"));
  await client.close();
});

test("encode_datum: allowance → d87a prefix (Constr 1)", async () => {
  const client = await connectedClient();
  const res = await client.callTool({
    name: "cav_encode_datum",
    arguments: { type: "allowance", json: ALLOWANCE },
  });
  assert.notEqual(res.isError, true);
  const out = textOf(res);
  assert.equal(out.kind, "VaultDatum.Allowance");
  assert.ok((out.hex as string).startsWith("d87a"));
  await client.close();
});

test("build_order: invalid direction → isError (never a silent fallback)", async () => {
  const client = await connectedClient();
  const res = await client.callTool({
    name: "cav_build_order",
    arguments: {
      poolPolicy: "0a11c3",
      poolName: "0bee",
      amount: "100",
      direction: "xyz",
      canceller: "dd",
      vaultScript: "11",
      maxBatcherFee: "2000000",
      expiry: "1500",
      maxTip: "500000",
    },
  });
  assert.equal(res.isError, true);
  await client.close();
});

test("check_limits: allowance missing configRef → isError (E30 pin required)", async () => {
  const client = await connectedClient();
  const { configRef: _removed, ...noPin } = ALLOWANCE;
  const res = await client.callTool({
    name: "cav_check_limits",
    arguments: { allowance: noPin, config: CONFIG },
  });
  assert.equal(res.isError, true);
  await client.close();
});

test("malformed input → isError with message (never a crash)", async () => {
  const client = await connectedClient();
  const res = await client.callTool({
    name: "cav_check_limits",
    arguments: { allowance: { agent: "zz" }, config: CONFIG },
  });
  assert.equal(res.isError, true);
  const out = textOf(res);
  assert.equal(out.ok, false);
  assert.ok(typeof out.error === "string" && (out.error as string).length > 0);
  await client.close();
});