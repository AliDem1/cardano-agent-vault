# Security Policy

## Scope & posture

cardano-agent-vault is **fund-moving infrastructure**. Its security model is deliberately narrow:

- **The chain enforces; nothing else does.** All bounds live in the Aiken validators. The SDK/CLI/MCP offline checks are advisory mirrors — a compromised tool can degrade liveness or mislead, but it can never authorize an out-of-bounds spend.
- **No custody by design.** Owner keys never touch this codebase; `signer/` holds agent allowance keys only. A stolen agent key loses at most the allowance.
- **Deny-by-default** everywhere: unknown datum shapes, missing cap entries, foreign inputs, unpinned script hashes → reject.
- **Hard audit gate:** no mainnet deployment of any component before an independent audit pass (docs/AUDIT_SCOPE.md defines the scope).

## Threat model

`docs/THREAT_MODEL.md` — every edge (E1–E29) maps to a test or a written disposition. Open questions/gates (OQ-1/2/3) are listed there with their resolution paths.

## Known limitations (current, honest)

- Slice-1 is **offline-verified only**. No devnet E2E, preprod attack replays, or budget measurements have run yet — they are the next milestone (SPEC §14), not completed work.
- Wire compatibility with **real** Minswap datums is pending structural verification (OQ-2) against live mainnet/preprod example transactions; the encoder conventions themselves are CSL+Aiken-verified.
- Allowance UTxOs are not yet token-authenticated (E23/E25 — fix lands Slice-3). No victim-fund impact; tooling-provenance impact only.

## Reporting a vulnerability

**Do not open a public issue for security findings.**

1. Email the maintainer via the GitHub profile (AliDem1) with ["security contact" preference](https://github.com/settings/security), or open a draft security advisory on the repo once public.
2. Include: component, reproduction (datum hex / tx structure where relevant), impact assessment.
3. Expect acknowledgment within 72h. Critical fund-risk findings get priority triage; fixes land before any mainnet milestone regardless.

## Supported versions

| Version | Status |
|---|---|
| 0.1.x | Pre-audit, offline-verified. **Not for mainnet use.** |