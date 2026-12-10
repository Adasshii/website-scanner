---
phase: quick
plan: 261210-ls6
subsystem: scanner-service ai
tags: [i18n, prompts, design-findings]
status: complete
requires: [261209-u0w, 261209-un6]
provides:
  - English language block for the issue enhancement prompt
  - English language block for the why-it-matters prompt
affects: [scanner-service/src/ai.ts, lib/scanner-ai-locale-overrides.test.ts]
key-files:
  modified:
    - scanner-service/src/ai.ts
    - lib/scanner-ai-locale-overrides.test.ts
decisions:
  - "Fixed two prompts (enhanceIssueBatch, generateWhyItMatters), left generateComprehensiveAnalysis alone"
  - "English block translates rather than echoes, and carries the Dutch block's carve-out list"
  - "Why-it-matters English block has no carve-out list, matching the Dutch one"
commits: 3
plan_head_before: 63641aae56c60b0b97ed21c6854e00e81547646b
plan_head_after: a0381a7cc734c3d92ea6a6a2ce57358658c83f34
actuals:
  tasks: 3
  commits: 3
completed: 2026-12-10
---

# Phase quick Plan 261210-ls6: Tell the English pass to write English Summary

The English enhancement pass and the English why-it-matters pass now name English as their target language and tell the model to translate what it is given, so a Dutch-stored design finding no longer comes back Dutch in `issues_alt`.

## What changed

`scanner-service/src/ai.ts`: two lines. Each `languageBlock` ternary had `: ""` as its English branch. Both now carry a real English instruction. The Dutch branches are untouched (the diff against `origin/main` removes exactly those two `: ""` lines and adds the two English lines).

Enhancement prompt, English block:

```
LANGUAGE: Rewrite the title, description, and recommendation in natural business English. The text you are given may be in another language; translate it into English rather than echoing it back. Do not translate code, HTML tags, CSS selectors, file names, brand names, or quoted attribute values — leave them as-is.
```

Why-it-matters prompt, English block:

```
LANGUAGE: Write each one-sentence impact in natural business English. The issue titles you are given may be in another language; write the impact in English regardless.
```

`lib/scanner-ai-locale-overrides.test.ts`: a `mirroringModel()` helper beside `routedModel()`. It answers in the language the prompt names; when the prompt names none it echoes the stored title (and description) it was handed. That is the live defect reproduced in a unit test. Seven new cases in one describe block, driven through `runLocaleAiPipeline`.

## Commits

| Task | Commit | Description |
|------|--------|-------------|
| 1 | 7a2c0e9 | English enhancement block, mirroring-model helper, four tests |
| 2 | aaded84 | English why-it-matters block, helper extended, three tests |
| fix | a0381a7 | `Array.from` around `matchAll` so the root type-check passes |

## RED evidence

- Task 1, before the source edit: 2 of 4 new cases failed. "writes an English title for a design finding stored in Dutch" received `"Titel van deze scan design-unclear-offer"` (the stored Dutch title echoed back) where `"EN title design-unclear-offer"` was expected. "tells the model to translate and carries the carve-out list" failed because the prompt lacked `natural business English`. The English-control and Dutch-unchanged cases were green. After the edit: 27/27.
- Task 2, before the source edit: 1 of 3 new cases failed. The impact sentence received `"Titel van deze scan design-unclear-offer"` where `"EN impact design-unclear-offer"` was expected. After the edit: 30/30.

The first draft of the Task 1 control asserted the exact `EN title` string and went red too, because an echoing model returns the English input unchanged. It now accepts either the echoed English title or the English rewrite, which is what "green before and after" means for English input.

## Gates (real results)

- `npx vitest run lib/scanner-ai-locale-overrides.test.ts`: 1 file, 30 passed (23 pre-existing, 7 new).
- `npx tsc --noEmit`: exit 0. It failed once mid-task (TS2802, direct iteration of `matchAll` under the root target) and was fixed in a0381a7.
- `npx tsc --noEmit -p scanner-service/tsconfig.json`: exit 0.
- `npm run lint`: no ESLint warnings or errors.
- Non-comment `natural business English` count in `ai.ts`: 2. `natural business Dutch`: 2.
- Untouched-files diff against `origin/main` (b68114b), including `app`: empty.
- Scope: outside `.planning/`, the diff names exactly `lib/scanner-ai-locale-overrides.test.ts` and `scanner-service/src/ai.ts`.
- The full suite was not run. No live model call, no re-scan, no database, no push.

## Finding 1: the third prompt, left alone

`generateComprehensiveAnalysis` (`ai.ts:265`) has the same nl-only language block, but no design-finding text can reach it on either scan path.

- Its issue text is `topIssueList` and `effortContext`, both built from `summary.topIssues`.
- Quick scan: `summary` is `buildSummary([result])` at `index.ts:213` over analyzer issues only. Design findings merge in the background update at `:154`, after the response.
- Full scan: `summary` is `buildSummary(results)` at `:470`. Design findings merge at `:530`-`:551`, and `summary.topIssues` is reassigned at `:599`, after the pipeline call at `:576`.
- `pages` contributes only `p.data.*` and an id-keyed page count, never issue text. Analyzer titles and descriptions are English-only.

Caveat, separate defect, out of scope: `pageDataSummary` feeds the site's own title, description, h1 and CTA link text. On a Dutch site those are Dutch, so an English verdict could in principle pick up a Dutch phrase from the site's own words. That is not design-finding text.

The `natural business English` count of exactly 2 is the proof that this prompt was not touched.

## Open follow-up (carried forward, not fixed)

Quick-scan merge-order gap. On a QUICK scan the design findings are merged at `index.ts:168`, after the AI pipeline has already run at `:260`. So `issues_alt` has no entry for them at all, and the alt view shows them in the primary language. This change cannot reach that case, because the English pass is never handed those issues.

## Deviations from Plan

**1. [Rule 1 - Bug] Root type-check rejected `matchAll` iteration in the new helper**
- **Found during:** Task 3 gates
- **Issue:** `for (const m of prompt.matchAll(...))` raised TS2802 under the root tsconfig target. vitest had passed it.
- **Fix:** wrapped both in `Array.from(...)`, as the file's existing `idsIn` already does.
- **Files modified:** `lib/scanner-ai-locale-overrides.test.ts`
- **Commit:** a0381a7

**2. [Test adjustment] Task 1 control assertion loosened**
- The plan's control ("English title is the English rewrite") cannot be green before the fix with an echoing model. It now accepts the echoed English input or the English rewrite. Same for the Task 2 control.

**3. [Reuse] The plan's `enhancePrompts` was already in the file** (line ~349). I removed my duplicate and reused it.

## Known Stubs

None.

## Threat Flags

None. Both new blocks are fixed literals with no interpolation.

## Not verified live

No real model was called. The first real English translation of a design finding will be the next Dutch-primary scan.

## Self-Check: PASSED

- 7a2c0e9, aaded84, a0381a7 are ancestors of HEAD.
- Both changed files exist and are committed; working tree clean apart from this SUMMARY.
