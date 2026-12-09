---
phase: quick
plan: 261209-vpm
subsystem: scanner-service/ai
tags: [prompt, issue-headings, english, design-findings, tdd]
requires: [261209-u0w, 261209-un6]
provides:
  - English issue headings rewritten in plain language by the enhancement pass
  - the ten approved design-finding headings held back on the English path, in code
affects: [scanner-service/src/ai.ts]
key-files:
  modified:
    - scanner-service/src/ai.ts
    - lib/scanner-ai-locale-overrides.test.ts
decisions:
  - "D-vpm-01: ai.ts extends its existing ./design-findings import with DESIGN_FINDING_KEYS; no new module, design-findings.ts untouched"
  - "D-vpm-02: the title exclusion is enforced twice: parse time (binding) and prompt time (saves tokens)"
  - "D-vpm-03: English title capped at 60 characters, same as Dutch"
  - "D-vpm-04: Dutch is left exactly as it is, including rewriting the ten approved Dutch titles. Separate open question for Joshua."
  - "D-vpm-05: design-cookie-banner-blocking is also the analyzer's own cookie-banner id, so that issue is held back from English title rewriting too; its title is already plain"
status: complete
metrics:
  duration: about 5 minutes
  completed: 2026-12-09
  tasks: 2
  files: 2
actuals:
  tokens: 3400
  tasks: 2
  commits: 2
plan_head_before: a25e6aafe5884b0385ddee0b13272263c7040e37
plan_head_after: 79c3536f861e0aeacb6d2f665c9936a177a91507
---

# Phase quick Plan 261209-vpm: Plain-English issue headings Summary

The English enhancement pass now asks the model for a short plain-language title (max 60 characters) for each issue, and a title the model returns for any of the ten `DESIGN_FINDING_KEYS` is dropped in code so the approved headings survive.

## What changed

`scanner-service/src/ai.ts`, in `enhanceIssueBatch`:

- The English response shape now carries `"title": "<short plain-language title>"`.
- The English instruction line ends with: ` Also provide a short plain-language title (max 60 characters).`
- When the batch contains a design finding, the English prompt tags that issue's line with `[keeps its own title]` and adds: `Issues marked "[keeps its own title]" already have an approved heading: leave the "title" field out for those.` Both are absent when the batch has none.
- Parse-time guard in the field loop: `if (field === "title" && !dutch && keepsCodeOwnedTitle(id)) continue;`. A dropped title is indistinguishable from one the model never sent, so the existing `rewrite.title || issue.title` and `enhanced?.title ?? original.title` fallbacks do the work. Neither was touched.
- `keepsCodeOwnedTitle(issueId)` is exported and built from `DESIGN_FINDING_KEYS` alone. The ten keys are not restated.
- Three comments that the change made wrong were corrected (the `enhanceIssueDescriptions` doc comment and the override-loop comment in `runLocaleAiPipeline`; the stale test comment in the `past the old cap` English branch).

The exclusion is title-only. A design finding still gets the model's rewritten description and recommendation.

## Why the guard is gated to the non-Dutch path

The Dutch pass rewrites the ten approved Dutch titles today. Whether it should is a separate question already put to Joshua. Gating the parse guard and the prompt marker to the English path keeps shipped Dutch behaviour byte-identical (D-vpm-04). The diff against `a25e6aa` shows the Dutch strings unchanged; only the `locale === "nl"` tests were replaced by one hoisted `dutch` constant.

## Tests

`lib/scanner-ai-locale-overrides.test.ts` went from 11 to 19 tests. `routedModel` gained one option (`englishTitles`) rather than a parallel helper, and a `designIssue()` factory sits beside `issue()`.

TDD order followed. RED on Task 1: the prompt-asks case and the disobedient-model case failed for the stated reasons (no 60-character title request; `EN title design-unclear-offer` overwrote the approved heading). The plain-title-lands case already passed before the change, because the parse loop accepts a title for any id; it stays as a characterisation of the behaviour Joshua asked for. RED on Task 2: the marker case failed (no marker in the prompt). The ten-key sweep and the Dutch pins passed against the Task 1 code, as the plan expected, and stay as regression guards.

## Gate results (measured, from the worktree)

| Gate | Result |
| --- | --- |
| `npx vitest run lib/scanner-ai-locale-overrides.test.ts` | 1 file, 19 tests passed (baseline 11) |
| `npx tsc --noEmit` | exit 0 |
| `npx tsc --noEmit -p scanner-service/tsconfig.json` | exit 0 |
| `npm run lint` | No ESLint warnings or errors |
| Out-of-scope diff gate (`origin/main` = `a25e6aa`) | empty |
| In-scope diff gate | exactly `lib/scanner-ai-locale-overrides.test.ts` and `scanner-service/src/ai.ts` |
| `grep -c DESIGN_FINDING_KEYS scanner-service/src/ai.ts` | 3 |

The full suite was not run, as instructed.

## Deviations from Plan

None to the plan's behaviour or scope.

One process note: the task-commit protocol's worktree allow-list (`agent-*` branch names) does not match this worktree's branch `fix/plain-english-headings`. The orchestrator named that branch as the working branch, it is not a protected branch, and HEAD was attached, so commits went there. No branch was switched.

## Known Stubs

None.

## Threat Flags

None. No new endpoints, auth paths, file access or schema. T-vpm-01 is mitigated by the parse-time drop; T-vpm-02 (model titles unbounded by code) is accepted as the plan states, because the Dutch path already carries the same trust; T-vpm-SC: no installs, and both `package.json`/lockfile pairs are in the empty out-of-scope diff.

## Not verified

Nothing has run against the live model. No scan, no Anthropic call, no deploy. The first live call against the new prompt is Joshua's next scan.

## Self-Check: PASSED

- FOUND: `scanner-service/src/ai.ts`, `lib/scanner-ai-locale-overrides.test.ts`
- FOUND commits: b963d60, 79c3536 (both ancestors of HEAD)
- `git rev-list --count a25e6aa..HEAD` = 2, matches `commits: 2`
