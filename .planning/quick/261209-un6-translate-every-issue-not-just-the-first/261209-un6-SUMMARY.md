---
phase: quick
plan: 261209-un6
subsystem: scanner-service
tags: [ai, i18n, issue-enhancement, batching]
requires:
  - quick 261209-u0w
provides:
  - every distinct issue is rewritten, uncapped, in both locales
  - multi-page scans keep their translations
affects:
  - scanner-service/src/ai.ts
tech-stack:
  added: []
  patterns: [dedupe-by-id, per-batch deadline, id-keyed model answers]
key-files:
  created: []
  modified:
    - scanner-service/src/ai.ts
    - lib/scanner-ai-locale-overrides.test.ts
decisions:
  - "D-un6-04: parallel batches of 15 distinct issues, merged by id (not one uncapped call)"
  - "D-un6-05: each batch has its own deadline at 80% of the caller's budget"
  - "D-un6-06/07: answers keyed by issue id; keys the batch did not ask about are dropped"
  - "D-un6-10: closes D-u0w-03 from quick task 261209-u0w"
metrics:
  tasks: 2
  files: 2
  completed: 2026-12-09
status: complete
actuals:
  tokens: 38000
  tasks: 2
  commits: 3
plan_head_before: 550b7f7399f92a27218355495b154d5a859fd377
plan_head_after: 39e7c647556fd0d0bb39334099c09bf0abdbb7e5
---

# Quick 261209-un6: Translate every issue, not just the first Summary

`enhanceIssueDescriptions` now rewrites every distinct issue id, in parallel batches of 15 with a per-batch deadline and id-keyed answers, and the override map is built from an id-deduplicated list so a multi-page scan keeps its translations.

## Closes D-u0w-03

This closes the open follow-up D-u0w-03 recorded by quick task 261209-u0w ("on a scan with more than 15 issues the English view would read the stored Dutch description for issues 16 and up"). The 15 and 25 caps are gone, so issue 16 and up now get an English rewrite and a Dutch rewrite.

## What changed

- **Dedupe.** New module-local `distinctById` (last occurrence wins, the same expression `generateWhyItMatters` already used, which now calls it). `runLocaleAiPipeline` builds `issueOverrides` from `distinctById(issues)`. A later, un-enhanced copy of an id on another page can no longer replace the entry built from an earlier one. The primary report benefits too, because index.ts spreads the same map back over the stored issues.
- **No cap.** The `slice(0, locale === "nl" ? 25 : 15)` is removed.
- **Call shape (D-un6-04).** Parallel batches of `ISSUE_ENHANCE_BATCH_SIZE = 15` distinct issues, merged by id. One uncapped call was rejected: `withTimeoutLocal` falls back to the unchanged list for the whole locale, so one oversized call overrunning the budget would lose every translation. **A 38-distinct-issue scan now makes 3 enhancement calls per locale** (15 + 15 + 8), 6 across both locales, plus the unchanged comprehensive-analysis and why-it-matters calls (10 model calls per scan in total, up from 6).
- **Per-batch deadline (D-un6-05).** `enhanceIssueDescriptions(issues, locale, timeoutMs = 30000)`. Each batch races its call against `Math.max(1, Math.floor(timeoutMs * 0.8))`, resolves to an empty result on timeout or error, and clears its timer when it settles. `runLocaleAiPipeline` passes its own budget down; the outer `withTimeoutLocal` stays as the backstop.
- **Id-keyed answers (D-un6-06, D-un6-07).** The prompt list prefix gains `id="<id>"` and the closing instruction asks for a JSON object keyed by id. A key not in that batch's id set is dropped and logged. A field is accepted only when it is a non-empty string. Everything else in the prompt is byte-identical.
- **Full-length return.** Every path returns the same number of issues in the original order, the rewrite applied to every occurrence of an id.

## Tests

`lib/scanner-ai-locale-overrides.test.ts` goes from 4 to 11 cases. No test reaches the network: the key is stubbed or `scanner-service/src/llm` is mocked.

- Multi-page: 20 distinct issues x 3 pages (60 entries): all 20 carry Dutch title, description, recommendation and whyItMatters; the bogus key is dropped; the enhancement prompt is called `ceil(20 / 15) = 2` times. Before the source change this case failed with only `whyItMatters` present, the production defect reproduced.
- Past the old cap: 30 distinct issues, one page, both locales: the 30th is translated.
- A rejecting batch and a hanging batch each cost only their own issues. Both were seen to fail with the per-batch `.catch` removed (2 failures) and with the batch deadline lengthened past the outer budget (1 failure), then the source was restored.
- Full-length contract: 60 in, 60 out, original order, every occurrence rewritten; and total failure returns the input untouched.
- The existing Dutch-pass block moved to the id-keyed response shape and the new prompt discriminator in the same commit as the behaviour.

## Gates (run from the worktree)

- `npx vitest run lib/scanner-ai-locale-overrides.test.ts lib/scanner-analyzer.test.ts lib/scanner-design-findings.test.ts`: 3 files, 65 tests passed.
- `npx tsc --noEmit`: exit 0 (after the deviation below).
- `npx tsc --noEmit -p scanner-service/tsconfig.json`: exit 0.
- `npm run lint`: no ESLint warnings or errors.
- Diff against `6f4b3f1` names exactly `scanner-service/src/ai.ts` and `lib/scanner-ai-locale-overrides.test.ts` outside `.planning/`; the forbidden paths are untouched.
- No locale-conditional cap in live code of `ai.ts`.

## Deviations from Plan

**1. [Rule 1 - Bug] `for..of` over a `Map` rejected by the root tsconfig**
- **Found during:** Task 2 full gate run
- **Issue:** The root tsconfig compiles `ai.ts` through the test file's import at a target below es2015, so `for (const [id, rewrite] of result)` over a `Map` raised TS2802 at `scanner-service/src/ai.ts(616,33)`. The scanner-service gate had passed because its target is higher; only the root gate caught it.
- **Fix:** `result.forEach((rewrite, id) => rewrites.set(id, rewrite))`.
- **Files modified:** scanner-service/src/ai.ts
- **Commit:** ea768ee

**2. [Test refactor] Router mock factored into `routedModel`**
Task 1's inline mock moved into a shared `routedModel` helper so Task 2's cases reuse one seam. Task 2 therefore also edits Task 1's describe block; no behaviour change.

## Not done / not run

- Nothing has run against the live Anthropic API. No re-scan, no database access, no push, merge or deploy.
- This branch (`fix/translate-all-issues`) stacks on the unmerged PR #14 (`fix/english-issue-titles`, branch point `6f4b3f1`). The first real proof is the next multi-page NL scan, which is Joshua's step.
- The full test suite was not run (it times out on this machine).

## Known Stubs

None.

## Threat Flags

None. T-un6-01 is mitigated by the unknown-key drop (proven by the bogus `not-an-issue` key in the tests); T-un6-02 by the per-batch deadline inside the existing outer budget.

## Commits

- b78c613 fix(quick-261209-un6): translate every distinct issue, batched and keyed by id
- ea768ee fix(quick-261209-un6): merge batch results without iterating a Map
- 39e7c64 test(quick-261209-un6): prove a failing batch, a hanging batch, the old cap and full-length return

## Self-Check: PASSED

Files exist, commits are ancestors of HEAD, and the SUMMARY is intentionally uncommitted (docs commit handled by the orchestrator).
