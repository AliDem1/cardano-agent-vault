## What & why

<!-- One-paragraph summary. Link related issues. -->

## Checklist (see CONTRIBUTING.md)

- [ ] `npm run verify` green (contracts 126 + TS 116 + both drift guards + bin smoke)
- [ ] New threat edges recorded in `docs/THREAT_MODEL.md` with a test-or-reason disposition
- [ ] Wire vectors / differential tests regenerated if any encoding or schema changed (never hand-edited)
- [ ] Any rule change landed in BOTH the Aiken logic and its TS mirror, with tests on each side
- [ ] Docs updated (SPEC / AGENTS / README as relevant)
- [ ] No owner-key handling anywhere in `signer/` (agent keys only — by design)
- [ ] Nothing here touches mainnet before the audit gate (SPEC §10)
