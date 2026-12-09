---
trigger: always_on
---

# Project Quant — task workflow

The full rules live in `AGENTS.md` at the repo root. Read it from disk; this file is only the trigger.

1. Read `docs/ARCHITECTURE.md` → `docs/testing/FEATURE_MAP.md` → the one feature doc. Open only the target 1–2 files. Never scan the repo.
2. Edit only the owning subsystem directory. Shared code or a second subsystem = declare blast radius and follow `docs/testing/TESTING.md` Layer B.
3. Keep files under 300 lines and public APIs stable. No new dependencies, no speculative abstractions, no drive-by refactors.
4. Run the gate: `npm run typecheck && npm run lint && npm test && npm run build`, plus `npm run test:e2e` for UI changes. Then `node scripts/scope_check.mjs`.
5. Update the feature doc and `FEATURE_MAP.md` in the same change. Report real command output, never a claim.
