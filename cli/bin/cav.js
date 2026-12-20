#!/usr/bin/env node
// Executable launcher for the `cav` bin — committed WITH the exec bit.
//
// Why a launcher instead of pointing `bin` at dist/index.js directly:
// npm creates node_modules/.bin symlinks at INSTALL time and SKIPS (never
// re-creates) bin targets that don't exist yet. A fresh clone runs
// `npm install` before `npm run build`, so a dist-pointing bin silently
// never gets linked (found by the fresh-clone sim in 0.3.19 — the CI bin
// smoke failed with exit 127 on a clean checkout). The launcher lives in
// git, so the link is ALWAYS created at install; it defers to
// dist/index.js at run time and errors cleanly if the build hasn't run.
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const target = join(here, "..", "dist", "index.js");
if (!existsSync(target)) {
  process.stderr.write("error: cli/dist/index.js not found — run `npm run build` first\n");
  process.exit(2);
}
await import(target);
