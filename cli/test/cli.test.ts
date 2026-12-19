import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const HERE = dirname(fileURLToPath(import.meta.url));
const CLI = resolve(HERE, "..", "src", "index.ts");
const BLUEPRINT = resolve(HERE, "../../contracts/plutus.json");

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

interface RunResult {
  status: number;
  stdout: string;
  stderr: string;
}

function run(args: string[], files: Record<string, unknown> = {}): RunResult {
  const dir = mkdtempSync(join(tmpdir(), "cav-test-"));
  try {
    const paths: Record<string, string> = {};
    for (const [name, content] of Object.entries(files)) {
      const p = join(dir, `${name}.json`);
      writeFileSync(p, JSON.stringify(content));
      paths[name] = p;
    }
    const resolved = args.map((a) => (paths[a] ? paths[a] : a));
    // spawnSync (not execFileSync): captures stdout AND stderr on every exit
    // path — the old execFileSync try/catch returned stderr: "" for successful
    // runs, which made success-path stderr assertions vacuous (found by the
    // E4-warning test).
    const res = spawnSync("node", ["--conditions=development", "--import", "tsx", CLI, ...resolved], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    return { status: res.status ?? 2, stdout: res.stdout ?? "", stderr: res.stderr ?? "" };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// ---------------------------------------------------------------- check-limits

test("check-limits: valid proposal → exit 0, ok:true", () => {
  const r = run(
    ["check-limits", "--allowance", "allowance", "--config", "config", "--outflows", "outflows", "--fee", "170000", "--json"],
    {
      allowance: ALLOWANCE,
      config: CONFIG,
      outflows: { ".": "10000000" },
    },
  );
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.equal(out.ok, true);
  assert.deepEqual(out.findings, []);
});

test("check-limits: over tx cap → exit 1, TX_CAP_EXCEEDED", () => {
  const r = run(
    ["check-limits", "--allowance", "allowance", "--config", "config", "--outflows", "outflows", "--json"],
    { allowance: ALLOWANCE, config: CONFIG, outflows: { ".": "60000000" } },
  );
  assert.equal(r.status, 1);
  const out = JSON.parse(r.stdout);
  assert.equal(out.ok, false);
  assert.ok(out.findings.some((f: { code: string }) => f.code === "TX_CAP_EXCEEDED"));
});

test("check-limits: paused config → exit 1, PAUSED", () => {
  const r = run(
    ["check-limits", "--allowance", "allowance", "--config", "config", "--json"],
    { allowance: ALLOWANCE, config: { ...CONFIG, paused: true } },
  );
  assert.equal(r.status, 1);
  assert.ok(JSON.parse(r.stdout).findings.some((f: { code: string }) => f.code === "PAUSED"));
});

test("check-limits: ADA outflow without ADA cap → exit 1, ADA_CAP_MISSING", () => {
  const r = run(
    ["check-limits", "--allowance", "allowance", "--config", "config", "--outflows", "outflows", "--json"],
    {
      allowance: { ...ALLOWANCE, txCaps: [] },
      config: CONFIG,
      outflows: { ".": "10000000" },
    },
  );
  assert.equal(r.status, 1);
  assert.ok(JSON.parse(r.stdout).findings.some((f: { code: string }) => f.code === "ADA_CAP_MISSING"));
});

test("check-limits: malformed input → exit 2", () => {
  const r = run(["check-limits", "--allowance", "allowance", "--config", "config", "--json"], {
    allowance: { ...ALLOWANCE, agent: "not-hex!" },
    config: CONFIG,
  });
  assert.equal(r.status, 2);
});

// ---------------------------------------------------------------- build-order

test("build-order: formula-computed minimum_receive (181 for the documented example)", () => {
  const r = run(
    [
      "build-order", "--pool-policy", "0a11c3", "--pool-name", "0bee", "--amount", "100",
      "--reserves-in", "1000", "--reserves-out", "2000", "--fee-num", "30", "--fee-den", "10000",
      "--canceller", "dd", "--vault-script", "11", "--max-batcher-fee", "2000000",
      "--expiry", "1500", "--max-tip", "500000", "--json",
    ],
  );
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.equal(out.ok, true);
  assert.equal(out.minimumReceive, "181");
  assert.equal(out.minimumReceiveFromFormula, true);
  assert.ok(out.datumHex.length > 0);
  assert.equal(out.datumHex.startsWith("d879"), true, "OrderDatum = Constr(0)");
});

test("build-order: formula without explicit fee params uses documented defaults (regression)", () => {
  // Regression: --fee-num/--fee-den descriptions promise defaults 30/10000;
  // without real commander defaults this crashed with BigInt(undefined).
  const r = run(
    [
      "build-order", "--pool-policy", "0a11c3", "--pool-name", "0bee", "--amount", "100",
      "--reserves-in", "1000", "--reserves-out", "2000",
      "--canceller", "dd", "--vault-script", "11", "--max-batcher-fee", "2000000",
      "--expiry", "1500", "--max-tip", "500000", "--json",
    ],
  );
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.equal(out.minimumReceive, "181");
  assert.equal(out.minimumReceiveFromFormula, true);
});

test("build-order: --all produces SAOAll + explicit min-receive", () => {
  const r = run(
    [
      "build-order", "--pool-policy", "0a11c3", "--pool-name", "0bee", "--all", "--min-receive", "7",
      "--canceller", "dd", "--vault-script", "11", "--max-batcher-fee", "2000000",
      "--expiry", "1500", "--max-tip", "500000", "--json",
    ],
  );
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.equal(out.summary.swapAmount, "ALL");
  assert.equal(out.minimumReceive, "7");
});

test("build-order: missing amount → exit 2", () => {
  const r = run(
    [
      "build-order", "--pool-policy", "0a11c3", "--pool-name", "0bee",
      "--canceller", "dd", "--vault-script", "11", "--max-batcher-fee", "2000000",
      "--expiry", "1500", "--max-tip", "500000", "--json",
    ],
  );
  assert.equal(r.status, 2);
});

test("build-order: invalid direction → exit 2 (never a silent fallback)", () => {
  const r = run(
    [
      "build-order", "--pool-policy", "0a11c3", "--pool-name", "0bee", "--amount", "100",
      "--direction", "xyz",
      "--canceller", "dd", "--vault-script", "11", "--max-batcher-fee", "2000000",
      "--expiry", "1500", "--max-tip", "500000", "--json",
    ],
  );
  assert.equal(r.status, 2);
});

test("build-order: invalid hex → exit 2 (strict fromHex at the boundary)", () => {
  const r = run(
    [
      "build-order", "--pool-policy", "zz", "--pool-name", "0bee", "--amount", "100",
      "--canceller", "dd", "--vault-script", "11", "--max-batcher-fee", "2000000",
      "--expiry", "1500", "--max-tip", "500000", "--json",
    ],
  );
  assert.equal(r.status, 2);
});

// ---------------------------------------------------------------- encode-datum

test("encode-datum: allowance → VaultDatum.Constr(1) (d87a…)", () => {
  // NOTE: file keys must not collide with flag VALUES (run() maps args→paths)
  const r = run(["encode-datum", "--type", "allowance", "--file", "allowanceFile", "--json"], { allowanceFile: ALLOWANCE });
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.equal(out.kind, "VaultDatum.Allowance");
  assert.ok(out.hex.startsWith("d87a"), `expected d87a prefix, got ${out.hex.slice(0, 8)}`);
});

test("encode-datum: config → VaultDatum.Constr(0) (d879…)", () => {
  const r = run(["encode-datum", "--type", "config", "--file", "configFile", "--json"], { configFile: CONFIG });
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.ok(out.hex.startsWith("d879"), `expected d879 prefix, got ${out.hex.slice(0, 8)}`);
});

test("encode-datum: redeemer OwnerManage/UpdateConfig → d87b prefix (alt 2)", () => {
  const r = run(["encode-datum", "--type", "redeemer", "--file", "redeemerFile", "--json"], {
    redeemerFile: { kind: "OwnerManage", action: { kind: "UpdateConfig", config: CONFIG } },
  });
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.equal(out.kind, "VaultRedeemer");
  assert.ok(out.hex.startsWith("d87b"), `expected d87b prefix (OwnerManage = Constr 2), got ${out.hex.slice(0, 8)}`);
});

// ---------------------------------------------------------------- keys generate

test("keys generate: 0600 file, 28-byte vkey hash, valid hex", () => {
  const dir = mkdtempSync(join(tmpdir(), "cav-keys-"));
  try {
    const r = run(["keys", "generate", "--out", dir, "--json"]);
    assert.equal(r.status, 0, r.stderr);
    const out = JSON.parse(r.stdout);
    assert.match(out.vkeyHash, /^[0-9a-f]{56}$/);
    assert.ok(existsSync(out.file));
    const mode = statSync(out.file).mode & 0o777;
    assert.equal(mode, 0o600, `file mode ${mode.toString(8)} !== 600`);
    const payload = JSON.parse(readFileSync(out.file, "utf8"));
    assert.equal(payload.algorithm, "ed25519");
    assert.match(payload.vkey, /^[0-9a-f]{64}$/);
    assert.match(payload.skey, /^[0-9a-f]{64}$/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("keys generate: role with path traversal → exit 2 (filename safety)", () => {
  const dir = mkdtempSync(join(tmpdir(), "cav-keys-"));
  try {
    const r = run(["keys", "generate", "--role", "../../evil", "--out", dir, "--json"]);
    assert.equal(r.status, 2);
    assert.match(r.stderr, /--role must match/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------- blueprint-info

test("blueprint-info: lists both validator script hashes (skips if contracts not built)", () => {
  if (!existsSync(BLUEPRINT)) {
    console.log("# skipping: contracts/plutus.json not built (run npm run contracts:build)");
    return;
  }
  const r = run(["blueprint-info", "--json"]);
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.ok(out.scripts.length >= 2);
  // Assert validator identity + hash shape, not exact hashes: any contract
  // edit changes the hash, and the blueprint is rebuilt from source in CI.
  const scripts = out.scripts as Array<{ hash: string; handlers: string[] }>;
  const handlers = scripts.flatMap((s) => s.handlers);
  assert.ok(handlers.some((t: string) => t.startsWith("vault.vault")), "vault validator present");
  assert.ok(
    handlers.some((t: string) => t.startsWith("minswap_adapter")),
    "adapter validator present",
  );
  // 56 hex chars = 28 bytes: the tagged blake2b-224 script hash used in
  // addresses (blake2b-224(version_tag || compiledCode); see docs/VERIFIED_API_FACTS.md).
  for (const s of scripts) assert.match(s.hash, /^[0-9a-f]{56}$/, "script hash is 28-byte hex");
});

// ---------------------------------------------------------------- version / help

test("--version matches cli/package.json (single-source, no drift)", () => {
  const pkg = JSON.parse(readFileSync(resolve(HERE, "..", "package.json"), "utf8")) as { version: string };
  const r = run(["--version"]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), pkg.version, `--version must equal package.json (${pkg.version})`);
});

test("--help exits 0 and lists the commands", () => {
  const r = run(["--help"]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /check-limits/);
  assert.match(r.stdout, /build-order/);
  assert.match(r.stdout, /encode-datum/);
  assert.match(r.stdout, /blueprint-info/);
});

// ---------------------------------------------------------------- check-limits validity wiring

test("check-limits: validity outside the window → exit 1, WINDOW_VIOLATION (flag wiring)", () => {
  const r = run(
    [
      "check-limits", "--allowance", "allowance", "--config", "config", "--outflows", "outflows",
      "--validity-start", "5000", "--validity-end", "6000", "--json",
    ],
    { allowance: ALLOWANCE, config: CONFIG, outflows: { ".": "10000000" } },
  );
  assert.equal(r.status, 1);
  const out = JSON.parse(r.stdout);
  assert.equal(out.ok, false);
  assert.ok(out.findings.some((f: { code: string }) => f.code === "WINDOW_VIOLATION"));
});

// ---------------------------------------------------------------- encode-datum type validation

test("encode-datum: unknown --type → exit 2", () => {
  const r = run(["encode-datum", "--type", "nonsense", "--file", "cfgFile", "--json"], { cfgFile: CONFIG });
  assert.equal(r.status, 2);
});

// ---------------------------------------------------------------- build-order E4 warning

test("build-order: zero minimum_receive prints the E4 slippage warning on stderr", () => {
  const r = run(
    [
      "build-order", "--pool-policy", "0a11c3", "--pool-name", "0bee", "--amount", "100",
      "--canceller", "dd", "--vault-script", "11", "--max-batcher-fee", "2000000",
      "--expiry", "1500", "--max-tip", "500000", "--json",
    ],
  );
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /minimum_receive = 0/);
  assert.match(r.stderr, /E4/);
});

// ---------------------------------------------------------------- crash resistance

/**
 * The CLI is the primary interface — it must NEVER die ugly. For every
 * adversarial input below: exit status stays in the documented set {0,1,2}
 * and stderr never leaks an unhandled exception (stack trace / TypeError /
 * ReferenceError / UnhandledPromiseRejection). A clean "error: …" message is
 * the only acceptable failure output.
 */
test("crash resistance: bad input never leaks a stack trace or invalid exit code", () => {
  const ADVERSARIAL_ARGS: string[][] = [
    [], // no args
    ["no-such-command"], // unknown command
    ["build-order"], // missing all required options
    ["build-order", "--pool-policy", "zz", "--pool-name", "0bee", "--amount", "100", "--canceller", "dd", "--vault-script", "11", "--max-batcher-fee", "1", "--expiry", "1", "--max-tip", "1", "--json"], // invalid hex
    ["build-order", "--pool-policy", "0a11c3", "--pool-name", "0bee", "--amount", "notanumber", "--canceller", "dd", "--vault-script", "11", "--max-batcher-fee", "1", "--expiry", "1", "--max-tip", "1", "--json"], // non-numeric amount
    ["build-order", "--pool-policy", "0a11c3", "--pool-name", "0bee", "--amount", "-5", "--canceller", "dd", "--vault-script", "11", "--max-batcher-fee", "1", "--expiry", "1", "--max-tip", "1", "--json"], // negative amount
    ["check-limits", "--allowance", "/nonexistent/file.json", "--config", "x", "--json"], // missing file
    ["check-limits", "--allowance", "a", "--config", "c", "--json"], // files a/c don't exist (raw args, no mapping)
    ["encode-datum", "--type", "bogus", "--file", "nope.json", "--json"], // bad type + missing file
    ["encode-datum", "--type", "allowance", "--file", "nope.json", "--json"], // missing file
    ["keys", "generate", "--role", "../../evil", "--out", "/tmp", "--json"], // role path traversal
    ["blueprint-info", "--blueprint", "/nonexistent/plutus.json", "--json"], // missing blueprint
    ["check-limits", "--allowance", "a", "--config", "c", "--fee", "-999", "--json"], // negative fee, missing files
    ["build-order", "--pool-policy", "", "--pool-name", "", "--amount", "0", "--canceller", "", "--vault-script", "", "--max-batcher-fee", "0", "--expiry", "0", "--max-tip", "0", "--json"], // empty strings + zeros
  ];
  const UGLY = /TypeError:|ReferenceError:|RangeError:|UnhandledPromiseRejection|\n\s+at\s|node:internal/;
  for (const [i, args] of ADVERSARIAL_ARGS.entries()) {
    const r = run(args);
    const label = args.join(" ") || "<none>";
    assert.ok([0, 1, 2].includes(r.status), `input #${i} (${label}): exit ${r.status} not in {0,1,2}`);
    assert.ok(!UGLY.test(r.stderr), `input #${i} (${label}): leaked an unhandled exception:\n${r.stderr}`);
  }
});