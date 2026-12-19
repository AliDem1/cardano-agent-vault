# DCA Bot Example — bounded agent strategy (offline planner)

A dollar-cost-averaging agent that trades ADA→token on Minswap V2 **within
on-chain bounds**. This example runs the full OFFLINE pipeline today
(limit check → order build → CBOR encoding); execution on-chain lands with
the devnet/preprod milestone (root SPEC.md §14).

## What it demonstrates

1. **Owner side:** an allowance with per-tx + window caps, a pool allowlist,
   fee cap, and expiry — encoded exactly as the vault validator expects
   (wire-vector-proven CBOR).
2. **Agent side:** a loop that, per tick: checks remaining limits offline,
   computes `minimum_receive` from pool reserves via the Minswap AMM
   formula, builds a `SwapExactIn` order datum, and refuses to proceed if
   any limit finding appears.
3. **Safety:** the agent holds NO owner keys and can never exceed its caps —
   the ledger rejects out-of-bounds spends regardless of what the agent's
   code (or a prompt injection) tries to do.

## Run

```bash
# from the repo root (after `npm install`)
node --import tsx examples/dca-bot/plan-bot.mjs --ticks 3
```

Outputs a per-tick plan: limits status, order datum hex, expected minimum
receive. No network, no keys, no funds.

## Wiring it to a real agent (MCP)

Add to your MCP client config (Claude Code / Cursor / LM Studio):

```json
{
  "mcpServers": {
    "cardano-agent-vault": {
      "command": "node",
      "args": ["--import", "tsx", "<repo>/mcp/src/server.ts"]
    }
  }
}
```

The agent then uses `cav_check_limits` before every `cav_build_order` — the
same pipeline as `plan-bot.mjs`, tool-driven.

## The strategy loop (pseudocode)

```text
for each tick:
  1. remaining = check_limits(allowance, config, planned_outflow)   # offline mirror
  2. if findings: log + skip tick (never attempt an out-of-bounds tx)
  3. min_receive = swapExactInDelta(reserve_in, reserve_out, fee, amount)
  4. order = buildSwapExactInOrder(...)  → datum CBOR
  5. [on-chain milestone] submit via agent allowance key; the vault validator
     + Minswap adapter re-check EVERYTHING on-chain regardless
```

Step 5's double-check is the point: the offline plan is UX, the ledger is
truth. An agent that drifts, gets hacked, or is prompt-injected can still
only ever spend inside its caps.