import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { generateKeyPair, keyHash, loadKeyPair, saveKeyPair, sign, verify } from "../src/keys.js";

test("generate: raw 32-byte keys, 28-byte hash", () => {
  const pair = generateKeyPair();
  assert.equal(pair.vkey.length, 32);
  assert.equal(pair.skey.length, 32);
  assert.equal(keyHash(pair.vkey).length, 28);
});

test("sign/verify round-trip", () => {
  const pair = generateKeyPair();
  const msg = new Uint8Array([1, 2, 3, 0xff, 42]);
  const sig = sign(pair.skey, msg);
  assert.equal(sig.length, 64);
  assert.ok(verify(pair.vkey, msg, sig));
});

test("verify rejects tampered message and wrong key", () => {
  const pair = generateKeyPair();
  const other = generateKeyPair();
  const msg = new Uint8Array([9, 9, 9]);
  const sig = sign(pair.skey, msg);
  assert.ok(!verify(pair.vkey, new Uint8Array([9, 9, 8]), sig));
  assert.ok(!verify(other.vkey, msg, sig));
});

test("save/load: 0600 file, integrity check passes", () => {
  const dir = mkdtempSync(join(tmpdir(), "cav-signer-"));
  try {
    const pair = generateKeyPair();
    const file = saveKeyPair(dir, "agent", pair);
    const mode = statSync(file).mode & 0o777;
    assert.equal(mode, 0o600);
    const { stored, pair: loaded } = loadKeyPair(file);
    assert.equal(stored.role, "agent");
    assert.equal(stored.algorithm, "ed25519");
    assert.deepEqual(loaded.vkey, pair.vkey);
    assert.deepEqual(loaded.skey, pair.skey);
    // the loaded key actually works
    const msg = new Uint8Array([7, 7]);
    assert.ok(verify(loaded.vkey, msg, sign(loaded.skey, msg)));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("saveKeyPair rejects roles that could escape the directory", () => {
  const dir = mkdtempSync(join(tmpdir(), "cav-signer-"));
  try {
    const pair = generateKeyPair();
    for (const bad of ["../evil", "a/b", "", "role with spaces", "x".repeat(65)]) {
      assert.throws(() => saveKeyPair(dir, bad, pair), /role must match/, `role ${JSON.stringify(bad)}`);
    }
    // a safe role still works
    const file = saveKeyPair(dir, "operator-1", pair);
    assert.ok(file.startsWith(dir));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("load rejects corrupt key file (hash mismatch)", () => {
  const dir = mkdtempSync(join(tmpdir(), "cav-signer-"));
  try {
    const pair = generateKeyPair();
    const file = saveKeyPair(dir, "agent", pair);
    // corrupt the vkey (keep valid hex + length so only the integrity check catches it)
    const raw = JSON.parse(readFileSync(file, "utf8"));
    const corrupt = new Uint8Array(32);
    corrupt.fill(0xab);
    raw.vkey = Buffer.from(corrupt).toString("hex");
    writeFileSync(file, JSON.stringify(raw));
    assert.throws(() => loadKeyPair(file), /integrity/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});