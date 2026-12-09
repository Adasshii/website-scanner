---
phase: quick
plan: 261209-u0w
subsystem: scanner-service
tags: [i18n, ai-pipeline, issue-titles]
requires: []
provides:
  - "runLocaleAiPipeline records a title override for every issue id in every locale pass"
affects: [scanner-service/src/ai.ts]
tech-stack:
  added: []
  patterns: ["vitest module mock of the model transport with an env-driven hasLlmKey"]
key-files:
  created: [lib/scanner-ai-locale-overrides.test.ts]
  modified: [scanner-service/src/ai.ts]
key-decisions:
  - "D-u0w-01: always record the title (enhanced when present, base otherwise)"
  - "D-u0w-03: description/recommendation keep differs-only behaviour (open follow-up)"
requirements-completed: [QT-261209-u0w]
status: complete
commits: 2
plan_head_before: 5143ad9e3565c20eead8fabd50572e100fa6a107
plan_head_after: 0f9c55b259ac110c20f3763226beb00d79281355
actuals:
  tokens: 1800
  tasks: 2
  commits: 2
completed: 2026-12-09
---

# Quick 261209-u0w: English report shows Dutch issue titles Summary

`runLocaleAiPipeline` now always records the issue title in a pass's `issueOverrides` (enhanced title when the model produced one, base analyzer title otherwise), so an English pass over an NL-primary scan carries the analyzer's English titles instead of leaving the view to fall back to the stored Dutch ones.

## What changed

- `scanner-service/src/ai.ts`: the title arm of the override loop. `const title = enhanced?.title ?? original.title; if (title) override.title = title;`. Nothing else in the file moved (prompts, 15/25 slice, timeouts, fallbacks, the description/recommendation/whyItMatters arms are unchanged).
- `lib/scanner-ai-locale-overrides.test.ts` (new, 4 tests): no-key English pass records the base title for every id and nothing else; mocked Dutch pass keeps the rewritten title for the rewritten issue and records the base title for the un-rewritten one.

## Verification

- TDD: the no-key tests failed before the fix with `expected [] to deeply equal [...]` (empty map), the intended reason, then passed after.
- Case B (un-rewritten issue gets a title) was seen to fail with the source change reverted to the base commit, then restored. The "rewritten title kept" test passes both ways, as a regression guard.
- Gates run: targeted vitest (3 files, 58 tests pass), `npx tsc --noEmit -p scanner-service/tsconfig.json` (exit 0), `npx tsc --noEmit` (exit 0), `npm run lint` (no warnings or errors), diff gates on `lib/i18n-helpers.ts`, `analyzer.ts`, `index.ts`, `llm.ts`, `messages`, `supabase/migrations`, `components`, `app` (all empty). `npm test` was not run.
- index.ts no-op check: both primary-override sites (lines 267 and 587) spread `ov.title` over issues; the primary pass records the title the issue already carries, so storing is unchanged.

## Deviations from Plan

None. Task 2's mocked block fit in the same file: the mock's `hasLlmKey` reads `process.env.ANTHROPIC_API_KEY`, so the no-key block is unaffected and no second file was needed.

## Open follow-ups

- D-u0w-03: `description` and `recommendation` still use differs-only recording. On an English pass with more than 15 issues (enhance slice cap), issues 16 and up, and any index the model omits, would still read the stored Dutch description and recommendation. Not hit by scan `b9d8181a` (14 issues). Joshua to decide.
- Full-scan path (index.ts ~576): `allIssues` flat-maps all pages, and the override map is keyed by issue id with last-write-wins. Titles are stable per id in the analyzer (`axe-*` uses `violation.help`), so the spread is a no-op, but a future analyzer change that makes a title page-specific would now have one page's title applied to all pages' issues of that id in the primary pass.

## Self-Check: PASSED

Files exist, commits 7b386da and 0f9c55b are ancestors of HEAD.
