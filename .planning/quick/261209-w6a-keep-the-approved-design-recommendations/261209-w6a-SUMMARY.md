---
phase: quick
plan: 261209-w6a
subsystem: scanner-service
tags: [ai, i18n, design-findings]
status: complete
requires: [quick-261209-vpm]
provides: [approved design recommendations never model-controlled, design titles translated in both locales]
key-files:
  modified:
    - scanner-service/src/ai.ts
    - lib/scanner-ai-locale-overrides.test.ts
decisions:
  - "Inject, never merely drop: the locale-correct approved recommendation is written in, so a withheld model field cannot fall back to the primary language's text."
  - "One helper (approvedDesignRecommendation), two call sites (override loop, enhanceIssueDescriptions merge)."
  - "The PR #17 title guard is removed in full; the plain-language English title request stays."
metrics:
  tasks: 3
  commits: 2
  plan_head_before: 183c474dc70932dd01b4b639cda63b138d5fade7
  plan_head_after: ebd79e01b872d1ae8f0f0c06f3490b364063ca0f
actuals:
  tokens: 9000
  tasks: 3
  commits: 2
completed: 2026-12-09
---

# Quick 261209-w6a: Keep the approved design recommendations

The ten approved design-finding recommendations are now injected from code in both locales, and the PR #17 title guard is gone, so design titles and descriptions are translated like every other issue.

## What changed

1. **Injection sites.** `approvedDesignRecommendation(issueId, locale)` in `scanner-service/src/ai.ts` returns `DESIGN_FINDING_RECOMMENDATIONS[key][toDesignLanguage(locale)]` for the ten design keys and `undefined` for any other id.
   - Binding site: the `runLocaleAiPipeline` override loop. `index.ts` reads `primaryAi.issueOverrides` for the stored columns and `altAi.issueOverrides` for `issues_alt.byId`, so both languages are decided there. The injection does not read `enhanced`, so a failed or timed-out batch still yields the approved text.
   - Second site: the `enhanceIssueDescriptions` merge, including its no-rewrite branch, so the exported function's own return value agrees with the override loop. Both call the one helper, so the rule cannot drift.
2. **Title guard removed, both halves.** The parse-time skip, the prompt marker constant, the `marked` predicate, the marker suffix in the issue list, the keep-sentence and the `keepsCodeOwnedTitle` predicate are deleted. The plain-language English title request and the Dutch prompt are unchanged.
3. **Why the guard had to go.** Design titles and descriptions are the design model's per-scan words in the primary language (`design-findings.ts` maps `finding.title` and `finding.evidence` straight through). On a Dutch-primary scan the guard left the English pass with no title for those ten ids, so `enhanced?.title ?? original.title` kept the Dutch heading: ten Dutch headings in the English report, the defect PR #14 fixed.

## Tests

Retired (they asserted the removed guard):
- `keeps an approved design heading even when the model volunteers a title for it`
- `keeps all ten approved headings against a model that returns a title for each`
- `marks a design finding as keeping its own title, with the sentence that goes with it`

Rewritten:
- `carries no marker and no instruction when the batch has no design finding` became `carries no marker and no keep-sentence for a batch with a design finding, and still asks for a plain title`.
- Describe headings renamed: `English pass: plain-language headings`, `English pass: the prompt carries no title guard`, `Dutch pass: design findings are rewritten like every other issue`. The two Dutch cases are unchanged.

Added:
- Tracer (2 cases, seen red before the source change): approved English recommendation, and translated title, for `design-unclear-offer` on a Dutch-primary scan.
- Ten-key sweep for the English pass, with an `en !== nl` vacuity guard per key.
- Ten-key primary Dutch pass.
- Failed-batch case through `runLocaleAiPipeline`.
- Two `enhanceIssueDescriptions` cases (approved English advice for a Dutch-stored finding, and the failed-batch case).

File went from 19 baseline tests to 23.

## Gates (all run from the worktree root)

- `npx vitest run lib/scanner-ai-locale-overrides.test.ts`: 23 passed.
- `npx tsc --noEmit`: exit 0.
- `npx tsc --noEmit -p scanner-service/tsconfig.json`: exit 0.
- `npm run lint`: no ESLint warnings or errors.
- Non-comment grep for the retired identifier and marker: 0 matches. `approvedDesignRecommendation` non-comment occurrences: 3.
- Out-of-scope diff against `origin/main`: empty. Non-`.planning` diff: exactly the two intended files.

## Deviations from Plan

- **Task 1/Task 2 commit split.** The whole `ai.ts` change (including the prompt-side guard removal planned for Task 2) went into the first commit, because removing only the parse-time skip would have left the prompt telling the model to omit titles. Tests were then split: commit 1 carries the tracer and the retired cases, commit 2 the widened coverage.
- **Pre-commit worktree branch allow-list.** The executor's `agent-*` branch-name check does not fit this user-specified worktree branch (`fix/plain-english-headings`). The protected-branch half of the check passed, and the commits follow the orchestrator's explicit instruction.

## Open follow-up (not fixed here)

On a QUICK scan the design findings are merged at `index.ts:168`, after the AI pipeline runs at `index.ts:260`, so they never reach the pipeline and `issues_alt` carries no entry for them. The alt view of a quick scan shows design findings in the primary language, titles and recommendations alike. Not fixed here: this task does not touch `index.ts`. The full-scan path (`index.ts:548` merges before `:563`) is unaffected.

## Not done

Nothing deployed, no live API call made, no site re-scanned, and the full test suite was never run.

## Self-Check: PASSED

Commits 92fb2fa and ebd79e0 are ancestors of HEAD; both source files exist.
