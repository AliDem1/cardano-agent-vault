/**
 * Read-only Koios provider (keyless). Endpoint shapes pinned from
 * cardano-tx-doctor's live-verified client (SPEC §4 there): POST arrays are
 * chunked under Koios's ~5120-byte body cap; public tier rate-limits (429)
 * with exponential backoff.
 *
 * This module NEVER submits transactions and NEVER holds keys — read-only by
 * construction, same safety posture as cardano-tx-doctor.
 */

export type Network = "mainnet" | "preprod" | "preview";

const BASES: Record<Network, string> = {
  mainnet: "https://api.koios.rest/api/v1",
  preprod: "https://preprod.koios.rest/api/v1",
  preview: "https://preview.koios.rest/api/v1",
};

export interface KoiosRow {
  [key: string]: unknown;
}

export class KoiosProvider {
  readonly network: Network;

  constructor(network: Network = "mainnet") {
    this.network = network;
  }

  private async post<T>(path: string, body: unknown, attempts = 3): Promise<T> {
    let lastErr: unknown = "unknown";
    for (let i = 0; i < attempts; i++) {
      const res = await fetch(BASES[this.network] + path, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (res.ok) return (await res.json()) as T;
      if (res.status === 429) {
        lastErr = new Error(`Koios ${path} -> HTTP 429 (rate limited)`);
        await sleep(1000 * 2 ** i);
        continue;
      }
      const text = await res.text().catch(() => "");
      throw new Error(`Koios ${path} -> HTTP ${res.status}: ${text.slice(0, 200)}`);
    }
    throw lastErr instanceof Error ? lastErr : new Error(`Koios ${path} failed: ${String(lastErr)}`);
  }

  /** Chunked POST (Koios body cap ~5120 bytes; sibling-verified chunk sizes). */
  private async postChunked<T>(path: string, key: string, items: string[], chunkSize: number): Promise<T[]> {
    const out: T[] = [];
    for (let i = 0; i < items.length; i += chunkSize) {
      const part = await this.post<T[]>(path, { [key]: items.slice(i, i + chunkSize) });
      if (Array.isArray(part)) out.push(...part);
    }
    return out;
  }

  /** Current UTxOs at one or more addresses. */
  async addressUtxos(addresses: string[]): Promise<KoiosRow[]> {
    return this.postChunked<KoiosRow>("/address_utxos", "_addresses", addresses, 25);
  }

  /** Chain tip (abs_slot as string from Koios — convert with BigInt()). */
  async tip(): Promise<{ abs_slot: bigint; block_height: number }> {
    const res = await fetch(BASES[this.network] + "/tip");
    if (!res.ok) throw new Error(`Koios /tip -> HTTP ${res.status}`);
    const rows = (await res.json()) as Array<{ abs_slot: string; block_height: number }>;
    if (!Array.isArray(rows) || rows.length === 0) throw new Error("Koios /tip returned no rows");
    return { abs_slot: BigInt(rows[0].abs_slot), block_height: rows[0].block_height };
  }

  /** Latest epoch parameters (protocol params live here). */
  async epochParams(): Promise<KoiosRow[]> {
    const res = await fetch(BASES[this.network] + "/epoch_params");
    if (!res.ok) throw new Error(`Koios /epoch_params -> HTTP ${res.status}`);
    return (await res.json()) as KoiosRow[];
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}