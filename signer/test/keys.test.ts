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

test("load rejects every corruption mode with a clean Error (never a bogus key)", () => {
  const dir = mkdtempSync(join(tmpdir(), "cav-signer-corrupt-"));
  try {
    const good = generateKeyPair();
    const base = saveKeyPair(dir, "agent", good);
    const pristine = JSON.parse(readFileSync(base, "utf8")) as Record<string, unknown>;

    const writeVariant = (name: string, content: string): string => {
      const f = join(dir, `${name}.json`);
      writeFileSync(f, content, { mode: 0o600 });
      return f;
    };

    // 1. truncated / malformed JSON
    const truncated = writeVariant("truncated", JSON.stringify(pristine).slice(0, 40));
    assert.throws(() => loadKeyPair(truncated), Error);
    // 2. empty file
    const empty = writeVariant("empty", "");
    assert.throws(() => loadKeyPair(empty), Error);
    // 3. missing algorithm field
    const noAlgo = { ...pristine };
    delete noAlgo.algorithm;
    assert.throws(() => loadKeyPair(writeVariant("noalgo", JSON.stringify(noAlgo))), /algorithm/);
    // 4. wrong algorithm
    assert.throws(
      () => loadKeyPair(writeVariant("wrongalgo", JSON.stringify({ ...pristine, algorithm: "secp256k1" }))),
      /algorithm/,
    );
    // 5. wrong-length vkey
    assert.throws(
      () => loadKeyPair(writeVariant("shortvkey", JSON.stringify({ ...pristine, vkey: "aabb" }))),
      /32-byte/,
    );
    // 6. non-hex vkey (Buffer.from silently drops bad chars -> wrong length -> rejected)
    assert.throws(
      () => loadKeyPair(writeVariant("badhex", JSON.stringify({ ...pristine, vkey: "zz".repeat(32) }))),
      Error,
    );
    // 7. the pristine file still loads (control — the corruption tests aren't false positives)
    assert.doesNotThrow(() => loadKeyPair(base));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});