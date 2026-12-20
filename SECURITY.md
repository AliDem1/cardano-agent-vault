# Security Policy

## Scope & posture

cardano-agent-vault is **fund-moving infrastructure**. Its security model is deliberately narrow:

- **The chain enforces; nothing else does.** All bounds live in the Aiken validators. The SDK/CLI/MCP offline checks are advisory mirrors — a compromised tool can degrade liveness or mislead, but it can never authorize an out-of-bounds spend.
- **No custody by design.** Owner keys never touch this codebase; `signer/` holds agent allowance keys only. A stolen agent key loses at most the allowance.
- **Deny-by-default** everywhere: unknown datum shapes, missing cap entries, foreign inputs, unpinned script hashes → reject.
- **Hard audit gate:** no mainnet deployment of any component before an independent audit pass (docs/AUDIT_SCOPE.md defines the scope).

## Threat model

`docs/THREAT_MODEL.md` — every edge (E1–E31) maps to a test or a written disposition. Open questions/gates (OQ-1/2/3) are listed there with their resolution paths.

## Known limitations (current, honest)

- Slice-1 is **offline-verified only**. No devnet E2E, preprod attack replays, or budget measurements have run yet — they are the next milestone (SPEC §14), not completed work.
- Wire compatibility with **real** Minswap datums is VERIFIED on live mainnet (OQ-2 resolved 2026-12-19, re-run 2026-12-20): 451/486 real order datums decode field-identically and re-encode byte-identically; 35 structurally foreign datums fail closed. Re-run: `scripts/verify-minswap-real-datums.mjs`.
- Allowance UTxOs are not yet token-authenticated (E23/E25 — fix lands Slice-3). No victim-fund impact; tooling-provenance impact only.
- **E30 (planted config → forged owner authority) was found and fixed in 0.2.0** — every config-reading path authenticates the reference against the allowance's `config_ref` pin, with attack-regression tests. Consequence accepted for Slice-1: treasury-only owner transactions (no allowance anchor) fail closed until the Slice-3 beacon/token design.
- **Dependency advisories — runtime tree is clean; dev tree is not (and cannot currently be fixed by us).** `npm audit --omit=dev` reports **0 vulnerabilities** for everything this project ships/runs. The dev toolchain tree carries advisories exclusively under `@aiken-lang/aiken@1.1.24` (the current release: axios binary-download path, glob/tar/cross-spawn/brace-expansion/minimatch in-repo file-op paths — no untrusted-input surface, never shipped). npm `overrides` were empirically proven ineffective for nested placements under npm 11.6.2, so no dead config is shipped; revisit when aiken updates its deps or npm fixes nested-override resolution.

## Reporting a vulnerability

**Do not open a public issue for security findings.**

1. Email the maintainer via the GitHub profile (AliDem1) with ["security contact" preference](https://github.com/settings/security), or open a draft security advisory on the repo once public.
2. Include: component, reproduction (datum hex / tx structure where relevant), impact assessment.
3. Expect acknowledgment within 72h. Critical fund-risk findings get priority triage; fixes land before any mainnet milestone regardless.

## Supported versions

| Version | Status |
|---|---|
| 0.3.x | Pre-audit, offline-verified; E30 fixed; latest toolchain/APIs (TS 7, McpServer, Node ≥22). **Not for mainnet use.** |
| 0.2.x | Pre-audit, offline-verified; E30 fixed. Superseded by 0.3.0 (toolchain/support-matrix change). **Not for mainnet use.** |
| 0.1.x | Pre-audit, offline-verified. Superseded by 0.2.0 (datum schema change). **Not for mainnet use.** |