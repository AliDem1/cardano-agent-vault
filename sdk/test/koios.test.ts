import assert from "node:assert/strict";
import { test } from "node:test";

import { KoiosProvider } from "../src/providers/koios.js";

/**
 * Mocked-fetch unit tests for the read-only provider (no network in CI):
 * endpoint URLs, timeout-signal wiring, 429 backoff, error surfacing, and
 * chunked POSTs under Koios's body cap.
 */

interface FakeCall {
  url: string;
  init: RequestInit | undefined;
}

interface FakeReply {
  ok: boolean;
  status: number;
  body?: unknown;
  text?: string;
}

function mockFetch(handler: (call: FakeCall, callIndex: number) => FakeReply): {
  calls: FakeCall[];
  restore: () => void;
} {
  const calls: FakeCall[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const call: FakeCall = { url: String(url), init };
    calls.push(call);
    const r = handler(call, calls.length - 1);
    return {
      ok: r.ok,
      status: r.status,
      json: async () => r.body,
      text: async () => r.text ?? JSON.stringify(r.body ?? ""),
    } as Response;
  }) as typeof fetch;
  return { calls, restore: () => void (globalThis.fetch = original) };
}

test("tip: network base URL + BigInt slot parse + timeout signal", async () => {
  const m = mockFetch(() => ({ ok: true, status: 200, body: [{ abs_slot: "142008923", block_height: 5548019 }] }));
  try {
    const tip = await new KoiosProvider("preprod").tip();
    assert.equal(tip.abs_slot, 142008923n);
    assert.equal(tip.block_height, 5548019);
    assert.equal(m.calls[0].url, "https://preprod.koios.rest/api/v1/tip");
    assert.ok(m.calls[0].init?.signal instanceof AbortSignal, "every request must carry a timeout signal");
  } finally {
    m.restore();
  }
});

test("tip: empty rows rejected (never a silent zero)", async () => {
  const m = mockFetch(() => ({ ok: true, status: 200, body: [] }));
  try {
    await assert.rejects(() => new KoiosProvider().tip(), /no rows/);
  } finally {
    m.restore();
  }
});

test("429: retries with backoff, then succeeds", async () => {
  const m = mockFetch((_c, n) =>
    n === 0 ? { ok: false, status: 429 } : { ok: true, status: 200, body: [{ abs_slot: "5", block_height: 1 }] },
  );
  try {
    const tip = await new KoiosProvider().tip(); // one ~1s backoff sleep
    assert.equal(tip.abs_slot, 5n);
    assert.equal(m.calls.length, 2);
  } finally {
    m.restore();
  }
});

test("non-429 HTTP error: throws with status + body snippet, no retry", async () => {
  const m = mockFetch(() => ({ ok: false, status: 500, text: "internal boom" }));
  try {
    await assert.rejects(() => new KoiosProvider().tip(), /HTTP 500: internal boom/);
    assert.equal(m.calls.length, 1);
  } finally {
    m.restore();
  }
});

test("addressUtxos: chunks POSTs under the Koios body cap (25/call)", async () => {
  const m = mockFetch(() => ({ ok: true, status: 200, body: [] }));
  try {
    const addrs = Array.from({ length: 60 }, (_, i) => `addr${i}`);
    await new KoiosProvider().addressUtxos(addrs);
    assert.equal(m.calls.length, 3, "60 addresses → 25 + 25 + 10");
    for (const c of m.calls) {
      const body = JSON.parse(String(c.init?.body)) as Record<string, string[]>;
      const arr = Object.values(body)[0];
      assert.ok(arr.length <= 25, `chunk too large: ${arr.length}`);
      assert.equal(c.url, "https://api.koios.rest/api/v1/address_utxos");
    }
  } finally {
    m.restore();
  }
});