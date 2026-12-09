# GEMINI.md

This file is a **pointer**, not a second copy. The full agent rules live in [`AGENTS.md`](AGENTS.md).

**Summary (read AGENTS.md for the actual rules):**
1. Read `docs/ARCHITECTURE.md` first, then `docs/testing/FEATURE_MAP.md`, then the one feature doc. Open only the 1–2 target files.
2. One subsystem = one owner directory. Shared code or a second subsystem means declaring blast radius.
3. Files under 300 lines, strict TypeScript, stable public APIs and storage keys.
4. After any change run `npm run typecheck && npm run lint && npm test && npm run build`, plus `npm run test:e2e` for UI changes, then `node scripts/scope_check.mjs`.
5. Update the matching feature doc and `docs/testing/FEATURE_MAP.md` in the same change.

If your context disagrees with `AGENTS.md` on disk, the disk wins. Read it.
