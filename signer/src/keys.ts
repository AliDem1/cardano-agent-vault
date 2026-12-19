/**
 * cardano-agent-vault signer — agent allowance-key primitives.
 *
 * SCOPE (Slice-1): ed25519 keypair generation, protected storage (0600),
 * raw-key hashing (BLAKE2b-224, the Cardano key-hash convention —
 * tx-doctor-verified), signing and verification.
 *
 * This is deliberately a PRIMITIVE library, not yet a daemon: full
 * transaction-witness assembly lands with the on-chain milestone (SPEC §14).
 * The security invariant it enforces from day one: only AGENT keys live
 * here. Owner keys never pass through this package.
 */

import {
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  randomBytes,
  sign as cryptoSign,
  verify as cryptoVerify,
  KeyObject,
} from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import blake from "blakejs";

/** DER prefixes for raw Ed25519 keys (standard, fixed). */
const PKCS8_PREFIX = Buffer.from("302e020100300506032b657004220420", "hex");
const SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");

export interface RawKeyPair {
  /** 32-byte raw ed25519 verification key. */
  vkey: Uint8Array;
  /** 32-byte raw ed25519 private seed. */
  skey: Uint8Array;
}

export interface StoredKey {
  role: string;
  algorithm: "ed25519";
  vkeyHash: string;
  vkey: string;
  skey: string;
  createdAt: string;
}

function toRawVkey(key: KeyObject): Uint8Array {
  const der = key.export({ type: "spki", format: "der" }) as Buffer;
  if (!der.subarray(0, SPKI_PREFIX.length).equals(SPKI_PREFIX)) {
    throw new Error("not an Ed25519 SPKI key");
  }
  return new Uint8Array(der.subarray(SPKI_PREFIX.length));
}

function toRawSkey(key: KeyObject): Uint8Array {
  const der = key.export({ type: "pkcs8", format: "der" }) as Buffer;
  if (!der.subarray(0, PKCS8_PREFIX.length).equals(PKCS8_PREFIX)) {
    throw new Error("not an Ed25519 PKCS8 key");
  }
  return new Uint8Array(der.subarray(PKCS8_PREFIX.length));
}

function privateKeyFromSeed(skey: Uint8Array): KeyObject {
  const der = Buffer.concat([PKCS8_PREFIX, Buffer.from(skey)]);
  return createPrivateKey({ key: der, format: "der", type: "pkcs8" });
}

function publicKeyFromVkey(vkey: Uint8Array): KeyObject {
  const der = Buffer.concat([SPKI_PREFIX, Buffer.from(vkey)]);
  return createPublicKey({ key: der, format: "der", type: "spki" });
}

/** Generate a fresh agent keypair (raw 32-byte keys). */
export function generateKeyPair(): RawKeyPair {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  return { vkey: toRawVkey(publicKey), skey: toRawSkey(privateKey) };
}

/** Cardano key hash: BLAKE2b-224 (28 bytes) of the raw verification key. */
export function keyHash(vkey: Uint8Array): Uint8Array {
  return blake.blake2b(Buffer.from(vkey), undefined, 28);
}

/** Sign arbitrary bytes with the raw seed (standard Ed25519, 64 bytes). */
export function sign(skey: Uint8Array, message: Uint8Array): Uint8Array {
  const sig = cryptoSign(null, Buffer.from(message), privateKeyFromSeed(skey));
  return new Uint8Array(sig);
}

export function verify(vkey: Uint8Array, message: Uint8Array, signature: Uint8Array): boolean {
  try {
    return cryptoVerify(null, Buffer.from(message), publicKeyFromVkey(vkey), Buffer.from(signature));
  } catch {
    return false;
  }
}

/** Save a keypair as 0600 JSON (never commit; agents must not read owner keys — there are none here). */
export function saveKeyPair(dir: string, role: string, pair: RawKeyPair): string {
  // Role becomes part of a filename — restrict to a safe charset so no value
  // can escape the directory ("../.." etc.).
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(role)) {
    throw new Error(`role must match [A-Za-z0-9_-]{1,64}, got ${JSON.stringify(role)}`);
  }
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  const file = resolve(dir, `cav-${role}-${randomBytes(4).toString("hex")}.json`);
  const payload: StoredKey = {
    role,
    algorithm: "ed25519",
    vkeyHash: Buffer.from(keyHash(pair.vkey)).toString("hex"),
    vkey: Buffer.from(pair.vkey).toString("hex"),
    skey: Buffer.from(pair.skey).toString("hex"),
    createdAt: new Date().toISOString(),
  };
  writeFileSync(file, JSON.stringify(payload, null, 2) + "\n", { mode: 0o600 });
  chmodSync(file, 0o600);
  return file;
}

export function loadKeyPair(file: string): { stored: StoredKey; pair: RawKeyPair } {
  const stored = JSON.parse(readFileSync(file, "utf8")) as StoredKey;
  if (stored.algorithm !== "ed25519") throw new Error(`unsupported algorithm ${stored.algorithm}`);
  const pair = {
    vkey: new Uint8Array(Buffer.from(stored.vkey, "hex")),
    skey: new Uint8Array(Buffer.from(stored.skey, "hex")),
  };
  if (pair.vkey.length !== 32 || pair.skey.length !== 32) throw new Error("key files must hold 32-byte raw keys");
  const hash = Buffer.from(keyHash(pair.vkey)).toString("hex");
  if (hash !== stored.vkeyHash) throw new Error("key file integrity check failed (vkeyHash mismatch)");
  return { stored, pair };
}

export const _internal = { toRawVkey, toRawSkey, privateKeyFromSeed, publicKeyFromVkey };