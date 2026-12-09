---
phase: quick
plan: 261209-vpm
type: execute
wave: 1
depends_on: []
files_modified:
  - scanner-service/src/ai.ts
  - lib/scanner-ai-locale-overrides.test.ts
autonomous: true
requirements: [QT-261209-vpm]

estimate:
  tokens: 34000
  raw_tokens: 34000
  tasks: 2
  confidence: low

must_haves:
  truths:
    - "An English report heading reads as plain language. The English enhancement prompt asks the model for a short title (max 60 characters) alongside the description and recommendation it already asks for, so a heading like `Elements must meet minimum color contrast ratio thresholds` stops sitting above a body that already reads plainly."
    - "The ten approved design-finding headings survive untouched on the English pass, EVEN IF the model volunteers a title for them. The guarantee is in code, not in the prompt: `enhanceIssueBatch` drops a `title` field whose issue id is in `DESIGN_FINDING_KEYS`. Today that field is accepted unconditionally for every id and every locale, so a model that volunteered an English title would already overwrite an approved heading."
    - "The exclusion is title-only, never a blanket skip. A design-finding issue still gets the model's rewritten description and recommendation; only its heading is code-owned. Its recommendation already comes from `DESIGN_FINDING_RECOMMENDATIONS` at creation time, so a rewrite there is a plain-language pass over approved text, which is today's behaviour and stays."
    - "The Dutch pass behaves EXACTLY as it does today, including the fact that it rewrites the ten approved Dutch titles. That is deliberate (D-vpm-04), it is a separate question already put to Joshua, and widening into it here would change shipped behaviour he has not decided on."
    - "An English model answer that omits a title still falls back to the analyzer's own title. `enhanceIssueDescriptions` applies `rewrite.title || issue.title` and `runLocaleAiPipeline` records `enhanced?.title ?? original.title`; neither fallback is touched, so a missing or empty title can never render a card with no heading."
    - "`npx tsc --noEmit` AND `npx tsc --noEmit -p scanner-service/tsconfig.json` both pass. The root tsconfig EXCLUDES `scanner-service` (tsconfig.json line 25), so the root gate alone would leave the one changed source file unchecked."
    - "The change is confined to `scanner-service/src/ai.ts` and `lib/scanner-ai-locale-overrides.test.ts`. `scanner-service/src/design-findings.ts`, `scanner-service/src/index.ts`, `scanner-service/src/analyzer.ts`, `lib/i18n-helpers.ts`, `components/`, `messages/`, `supabase/migrations/` and both `package.json`/lockfile pairs are untouched."
    - "No test reaches the network and no live model call is made. Every case either stubs `ANTHROPIC_API_KEY` empty or mocks `scanner-service/src/llm`, as the 11 existing tests in this file already do."
    - "The full suite is never run. It times out on this machine and reports a false failure. Only the one touched test file is run."
  artifacts:
    - "scanner-service/src/ai.ts: `enhanceIssueBatch` asks the English pass for a title, marks the design-finding issues in the prompt as keeping their own, and drops a model `title` for any `DESIGN_FINDING_KEYS` id on the English path at parse time."
    - "scanner-service/src/ai.ts: `keepsCodeOwnedTitle(issueId)` exported as the single membership test, built from `DESIGN_FINDING_KEYS` and nothing else, so the ten keys are never restated in `ai.ts`."
    - "lib/scanner-ai-locale-overrides.test.ts: extended with the plain-English-title case, the disobedient-model case, a parametrised sweep over every member of `DESIGN_FINDING_KEYS`, and the Dutch-stability pins. The existing `routedModel` helper gains one option rather than being duplicated."
  key_links:
    - "`ai.ts` learns the ten keys by extending its EXISTING `./design-findings` import (line 11, already importing `parseDesignAnalysisWithReport`, `toDesignLanguage` and the `DesignAnalysis` type). No new module, no edit to `design-findings.ts`, and that module stays free of package imports so the root Vitest suite can keep loading it."
    - "The title drop sits INSIDE `enhanceIssueBatch`'s response-parsing loop, next to the existing asked-id allowlist. That is the only point every model-written title passes through, so the guarantee cannot be bypassed by a model that ignores the prompt."
    - "`enhanceIssueDescriptions`'s `rewrite.title || issue.title` merge and `runLocaleAiPipeline`'s `enhanced?.title ?? original.title` override are both LEFT ALONE. Dropping the field upstream makes the existing fallback do the work: a dropped title is indistinguishable from a title the model never sent."
    - "The ten keys reach the AI pipeline on the FULL scan path only. `scanner-service/src/index.ts:548` merges the design issues into the page results and line 563 builds `allIssues` from them. The QUICK path (line 260) passes `result.issues`, and its design findings are merged later in the background block at line 168, after the pipeline has run. Both were confirmed before this plan was written; neither file is edited."
---

**Run everything from the worktree.** `cd "/Users/annan/Developer/Claude code/projects/website-scanner-headings"` first (branch `fix/plain-english-headings`, cut from `origin/main` at `a25e6aa`). Do NOT touch `projects/website-scanner`: it sits on an unrelated branch and branch switching there is denied by policy. Every path below is relative to this worktree root and every command assumes that cwd. `node_modules` is symlinked for the root and for `scanner-service`, so vitest, tsc and lint all run here.

<objective>
Rewrite English issue headings in plain language, and keep the ten approved design-finding headings exactly as the code wrote them.

Purpose: the English report already carries a plain-language body ("Some text on your site is too close in color to its background") under a technical heading ("Elements must meet minimum color contrast ratio thresholds"). The heading is the first thing a business owner reads and it is the one field the English pass never asks the model to rewrite. Joshua asked for that mismatch to go.

Output: `scanner-service/src/ai.ts` asks the English pass for a title and refuses one for the ten `DESIGN_FINDING_KEYS`; `lib/scanner-ai-locale-overrides.test.ts` proves both halves plus Dutch stability.
</objective>

<execution_context>
@~/.claude/gsd-core/workflows/execute-plan.md
@~/.claude/gsd-core/templates/summary.md
</execution_context>

<context>
@.planning/STATE.md
@.claude/CLAUDE.md

@scanner-service/src/ai.ts
@scanner-service/src/design-findings.ts
@lib/scanner-ai-locale-overrides.test.ts
</context>

<what_is_true_today>
Verified against `a25e6aa` before this plan was written. Do not re-derive it, and do not re-scan.

`enhanceIssueBatch` (`scanner-service/src/ai.ts`, roughly lines 630 to 690) asks the model to rewrite each issue's description and recommendation, and asks for a title ONLY when the locale is Dutch. Two places encode that: `fieldsForResponse` carries a `title` key for `nl` and not for `en`, and the instruction line ends with a Dutch-only sentence requesting a short Dutch title capped at 60 characters.

The response-parsing loop that follows accepts `title`, `description` and `recommendation` UNCONDITIONALLY for any id the batch asked about, with no locale test. So the English pass is title-free only because the prompt never asks. A model that volunteered a title today would have it applied, to any id, including the ten approved design keys.

The merge path is already correct and must not change. `enhanceIssueDescriptions` applies `rewrite.title || issue.title`, so an omitted title falls back to the analyzer's. `runLocaleAiPipeline` records `enhanced?.title ?? original.title` into the override for every distinct issue, so a rewritten English title reaches the report.

`scanner-service/src/design-findings.ts` owns the ten keys and their bilingual approved wording: `DESIGN_FINDING_KEYS` (exported, line 22) and `DESIGN_FINDING_RECOMMENDATIONS` (exported, line 57). The file is deliberately free of package imports so the root Vitest suite can load it. `ai.ts` line 11 already imports from it.

`lib/scanner-ai-locale-overrides.test.ts` holds 11 tests. Measured at `a25e6aa` on 2026-12-09: `npx vitest run lib/scanner-ai-locale-overrides.test.ts` passes, 1 file, 11 tests, about 1 second.
</what_is_true_today>

<decisions>
**D-vpm-01 — how `ai.ts` learns the ten keys.** Extend the existing `./design-findings` import on line 11 with `DESIGN_FINDING_KEYS`, and build one module-level `Set` plus one exported predicate from it. No new module, no second copy of the key list, and `design-findings.ts` is not edited, so it stays free of package imports and the root Vitest suite keeps loading it.

**D-vpm-02 — both guards, and why.** The exclusion is expressed twice. The load-bearing one is at PARSE time: drop a `title` the model returned for a `DESIGN_FINDING_KEYS` id. That is the stronger guarantee because it does not depend on the model obeying an instruction, and model output here is seeded by text from stranger websites. The second one is at PROMPT time: mark those issues as keeping their own title and tell the model to leave the field out for them. Prompt-side alone would be a request, not a rule. Parse-side alone would work, but it would pay tokens for titles it throws away and would spend the model's attention writing a heading nobody reads, on the same call that has to rewrite the description. Doing both costs four lines.

**D-vpm-03 — title length.** Max 60 characters for English, matching the Dutch sentence already in the prompt. No reason to diverge, and the report renders both in the same heading slot.

**D-vpm-04 — Dutch is left exactly as it is, on purpose.** The Dutch pass rewrites the ten approved Dutch titles today and will still rewrite them after this change. That is a separate question already put to Joshua. Widening into it here would change shipped behaviour he has not decided on, so the parse-side drop and the prompt marker are both gated to the non-Dutch path, and the Dutch prompt text is left byte-identical. Recorded, not acted on.

**D-vpm-05 — one shared id, accepted.** `design-cookie-banner-blocking` is both a `DESIGN_FINDING_KEY` and the id of the analyzer's own HTML cookie-banner issue (`scanner-service/src/analyzer.ts:900`). So the analyzer's version is excluded from English title rewriting too. Its title is already plain English ("Cookie banner covers the page"), so nothing is lost. Alternative considered and rejected: discriminate on `category` or on the finding's provenance, which would mean threading a flag through the merge in `index.ts`, a file that is out of scope.
</decisions>

<tasks>

<task type="tracer" tdd="true">
  <name>Task 1: End-to-end plain-English heading, with the ten approved keys held back</name>
  <precondition>cwd is the worktree root `/Users/annan/Developer/Claude code/projects/website-scanner-headings` on branch `fix/plain-english-headings`, with `node_modules` symlinked at the root and in `scanner-service/`. Confirm by running the gate command below once before editing: it must report 1 file, 11 tests passing.</precondition>
  <files>scanner-service/src/ai.ts, lib/scanner-ai-locale-overrides.test.ts</files>
  <read_first>`scanner-service/src/ai.ts` lines 1 to 20 (the existing `./design-findings` import), `enhanceIssueDescriptions` and `enhanceIssueBatch` (roughly 549 to 690), and `runLocaleAiPipeline`'s override loop (roughly 77 to 135). `lib/scanner-ai-locale-overrides.test.ts` in full: the `routedModel`, `idsIn`, `issue`, `enRewrite`, `nlRewrite` and `enhancePromptCalls` helpers are the setup to extend.</read_first>
  <behavior>
    Write these three first, see them fail, then implement. All three go through `runLocaleAiPipeline` with the transport mocked, which is the real production entry point.
    - Test 1 (prompt asks): on an English pass, the enhancement prompt (the call whose prompt matches the existing `ENHANCE_PROMPT` discriminator) requests a title and names the 60-character cap. RED today: the English branch requests only a description and a recommendation.
    - Test 2 (a plain title lands): on an English pass over two ordinary analyzer issues, with a mock that returns a title for every id it is asked about, `issueOverrides["missing-h1"].title` is the model's title, not the analyzer's. This is the behaviour Joshua asked for.
    - Test 3 (an approved heading survives a disobedient model): on an English pass over one design-finding issue plus one ordinary issue, with the SAME title-returning mock, `issueOverrides["design-unclear-offer"].title` is still the code-written input title, while `issueOverrides["design-unclear-offer"].description` IS the model's rewritten description and `issueOverrides["missing-h1"].title` IS the model's title. RED today: the parse loop accepts the title for any id, so the approved heading loses.
  </behavior>
  <action>
    Extend the existing test helpers rather than adding a parallel set. Give `routedModel(opts)` one more option, `englishTitles`, and when it is set have the English answer carry a title for every id `idsIn(prompt)` names, built from the existing `enRewrite` plus a `title` field. Add a small `designIssue(key, title)` factory alongside `issue()` that returns category `design` with the code-written heading. Add one `describe` block for the three cases above, reusing the existing `beforeEach`/`afterEach` shape (stub `ANTHROPIC_API_KEY`, spy on `console.error`, reset the mock).

    In `scanner-service/src/ai.ts`: add `DESIGN_FINDING_KEYS` to the existing `./design-findings` import on line 11 (per D-vpm-01). Near `ISSUE_ENHANCE_BATCH_SIZE`, add a module-level readonly `Set` built from `DESIGN_FINDING_KEYS` and an exported single-expression predicate `keepsCodeOwnedTitle(issueId: string): boolean` that tests membership. Do not restate any key.

    In `enhanceIssueBatch`: hoist one `const dutch = locale === "nl";` at the top and use it in place of the three existing `locale === "nl"` tests, leaving the Dutch strings byte-identical. Extend `fieldsForResponse`'s non-Dutch branch with a leading `title` key described as a short plain-language title, and extend the instruction line so the non-Dutch path also asks for a short plain-language title capped at 60 characters (per D-vpm-03), in the voice the surrounding prompt already sets. The Dutch branch and the Dutch sentence keep their exact current text.

    In the response-parsing loop, inside the per-field loop and before the field is written to the rewrite, skip the `title` field when the locale is not Dutch and `keepsCodeOwnedTitle(id)` is true. Leave the field loop's other two fields and the existing asked-id allowlist alone. Write the reason at the skip: the ten headings are code-owned, model output is untrusted here, and the Dutch path is deliberately not gated (D-vpm-04). Do not touch `enhanceIssueDescriptions`'s merge or `runLocaleAiPipeline`'s override loop: a dropped title is already indistinguishable from one the model never sent.
  </action>
  <verify>
    <automated>cd "/Users/annan/Developer/Claude code/projects/website-scanner-headings" && npx vitest run lib/scanner-ai-locale-overrides.test.ts && npx tsc --noEmit && npx tsc --noEmit -p scanner-service/tsconfig.json</automated>
  </verify>
  <done>The three new tests pass, the 11 pre-existing tests in the file still pass, and both type-check gates are clean. An English pass asks for a title, keeps the model's title for an ordinary issue, and keeps the code's title for a design-finding key whose description it still rewrites.</done>
  <reversibility rating="reversible">Prompt text and one parse-time guard in a single function; revert is a one-file `git revert`, and nothing is written to the database or deployed.</reversibility>
</task>

<task type="auto" tdd="true">
  <name>Task 2: Sweep all ten keys, stop asking for what we discard, pin Dutch</name>
  <files>scanner-service/src/ai.ts, lib/scanner-ai-locale-overrides.test.ts</files>
  <read_first>The `enhanceIssueBatch` prompt assembly as left by Task 1, and `DESIGN_FINDING_KEYS` in `scanner-service/src/design-findings.ts` lines 22 to 33.</read_first>
  <behavior>
    - Test 4 (every key, not just the one): parametrise over `DESIGN_FINDING_KEYS` imported from `../scanner-service/src/design-findings`. One English pass over all ten design-finding issues plus one ordinary issue (11 issues, so one batch at `ISSUE_ENHANCE_BATCH_SIZE` of 15) with the title-returning mock: all ten input titles survive, and the ordinary issue's title is the model's. An eleventh key added to the list in future is covered with no test edit.
    - Test 5 (the prompt stops asking): on an English pass over a batch containing a design-finding issue, the enhancement prompt marks that issue's line as keeping its own title and carries the instruction sentence that goes with the marker. On an English pass over ordinary issues only, that instruction sentence is absent.
    - Test 6 (Dutch is untouched): a Dutch pass over the same mixed batch still yields the model's Dutch title for the design-finding id, the Dutch prompt still carries its existing Dutch-title sentence verbatim, and the Dutch prompt carries no marker and no English title sentence.
  </behavior>
  <action>
    Add the three tests above to the same file, reusing `routedModel({ englishTitles: true })`, `designIssue()` and the existing `beforeEach`/`afterEach` shape from Task 1. For Test 5, read the prompt off `generateContentMock.mock.calls` the way `enhancePromptCalls()` already does.

    In `enhanceIssueBatch`, build the issue list so that a line for an id where `keepsCodeOwnedTitle(id)` is true and the locale is not Dutch carries a short fixed marker suffix, and append one instruction sentence telling the model to leave the title field out for the marked issues. Emit that sentence only when the batch actually contains a marked issue, so an instruction never appears with no referent. The marker and the sentence must never appear on the Dutch path: a Dutch prompt for a given batch stays byte-identical to today.

    Correct the two comments this change makes wrong, and nothing else: the doc comment above `enhanceIssueDescriptions`, which says titles are rewritten for Dutch only, and the comment in `runLocaleAiPipeline`'s override loop, which says an English pass never asks the model for a title. State what is true now, including that the ten approved headings are held back on the English path and that Dutch is deliberately unchanged. While there, correct the one stale test comment in the existing `past the old cap` English branch: its assertion still holds, but it now proves the fallback when a model omits a title, not that English never asks for one.
  </action>
  <verify>
    <automated>cd "/Users/annan/Developer/Claude code/projects/website-scanner-headings" && npx vitest run lib/scanner-ai-locale-overrides.test.ts && npx tsc --noEmit && npx tsc --noEmit -p scanner-service/tsconfig.json && npm run lint && OOS=$(git diff --name-only origin/main -- scanner-service/src/design-findings.ts scanner-service/src/index.ts scanner-service/src/analyzer.ts lib/i18n-helpers.ts components messages supabase/migrations package.json package-lock.json scanner-service/package.json scanner-service/package-lock.json) && test -z "$OOS" && INS=$(git diff --name-only origin/main -- . ':!.planning') && test "$(printf '%s\n' "$INS" | sort | tr '\n' ' ')" = "lib/scanner-ai-locale-overrides.test.ts scanner-service/src/ai.ts " && grep -c 'DESIGN_FINDING_KEYS' scanner-service/src/ai.ts</automated>
  </verify>
  <done>All ten approved headings survive an English pass against a model that returns a title for every one of them; the English prompt no longer asks for a title it would discard; the Dutch prompt and the Dutch titles are what they are today. Both type-check gates, lint, and the two diff gates pass, and `ai.ts` names `DESIGN_FINDING_KEYS` at least once.</done>
  <reversibility rating="reversible">Prompt text, tests and comments only.</reversibility>
</task>

</tasks>

<threat_model>
## Trust Boundaries

| Boundary | Description |
|----------|-------------|
| model to scanner | The enhancement response is model output seeded by text harvested from a stranger's website. It is parsed into fields that render in a report a prospect reads. |
| code-owned copy to model-owned copy | The ten approved design headings and their recommendations are written by Joshua and owned by `design-findings.ts`. Everything the enhancement call returns is not. |

## STRIDE Threat Register

| Threat ID | Category | Component | Severity | Disposition | Mitigation Plan |
|-----------|----------|-----------|----------|-------------|-----------------|
| T-vpm-01 | Tampering | `enhanceIssueBatch` response parsing, `title` field | medium | mitigate | A `title` returned for a `DESIGN_FINDING_KEYS` id is dropped at parse time on the English path, so approved copy cannot be overwritten by a model that ignores the prompt instruction. The existing asked-id allowlist (unknown keys dropped and logged) stays. |
| T-vpm-02 | Tampering | `enhanceIssueBatch` response parsing, title length and control characters | low | accept | Model titles are bounded by prompt instruction only, not by code: there is no `sanitise()` on this path, unlike `design-findings.ts`. The English path now carries the same trust the Dutch path has carried since before this change, over the same transport and into the same heading slot, so this adds no new class of exposure. Tightening it would mean changing the Dutch path too, which D-vpm-04 forbids in this task. |
| T-vpm-SC | Tampering | npm/pip/cargo installs | high | mitigate | No package-manager install in this plan. `package.json`, `scanner-service/package.json` and both lockfiles are in the Task 2 diff gate, so an install cannot land unnoticed. Any install would need a new plan carrying the package-legitimacy audit. |
</threat_model>

<verification>
All gates run from the worktree root, `/Users/annan/Developer/Claude code/projects/website-scanner-headings`.

1. `npx vitest run lib/scanner-ai-locale-overrides.test.ts` (baseline at `a25e6aa`: 1 file, 11 tests, about 1 second)
2. `npx tsc --noEmit`
3. `npx tsc --noEmit -p scanner-service/tsconfig.json` (required separately: the root tsconfig excludes `scanner-service`)
4. `npm run lint`
5. Out-of-scope diff gate: `git diff --name-only origin/main -- scanner-service/src/design-findings.ts scanner-service/src/index.ts scanner-service/src/analyzer.ts lib/i18n-helpers.ts components messages supabase/migrations package.json package-lock.json scanner-service/package.json scanner-service/package-lock.json` prints nothing.
6. In-scope diff gate: `git diff --name-only origin/main -- . ':!.planning' | sort` prints exactly `lib/scanner-ai-locale-overrides.test.ts` and `scanner-service/src/ai.ts`. The `.planning` exclusion is required, not cosmetic: this plan and its SUMMARY are themselves committed under `.planning/`, so an unrestricted diff would list them and the gate would fail on its own paperwork.

Both diff gates in the Task 2 `<automated>` block capture `git`'s output into a variable and check `git`'s own exit status BEFORE anything is piped. Written as `git ... | wc -l`, a `git` that fails (an unresolvable `origin/main`, a fetch-less clone) yields `0` and the gate reads as clean, which is the one way a scope gate can lie. The rebuilt form was proven in all four states on 2026-12-09 from this worktree: the expected two files pass, an empty diff fails, a stray third file fails, and an unresolvable ref fails instead of passing. `origin/main` resolves here to `a25e6aa`.

**NEVER run the full suite** (`npm test` / bare `npx vitest run`). It times out on this machine and reports a false failure. Run the one touched test file only.

**No live model call.** Do not re-scan, do not hit the Anthropic API, do not deploy. The first live call against the new prompt is Joshua's next scan.
</verification>

<success_criteria>
- An English pass asks the model for a short plain-language title capped at 60 characters and records it in `issueOverrides`.
- Each of the ten `DESIGN_FINDING_KEYS` keeps its code-written English heading even when the model returns a title for it, proven by a test parametrised over the exported list rather than over a hand-copied one.
- A design-finding issue still receives the model's rewritten description, so the exclusion is title-only.
- A Dutch pass is unchanged: same prompt text, same rewritten titles.
- `scanner-service/src/design-findings.ts` is byte-identical and still free of package imports.
- Gates 1 through 6 above all pass.
</success_criteria>

<output>
Create `.planning/quick/261209-vpm-rewrite-english-issue-headings-in-plain-/261209-vpm-SUMMARY.md` when done. Record: the exact prompt sentences added, the parse-time guard and why it is gated to the non-Dutch path, D-vpm-04 and D-vpm-05 as carried-forward decisions, the measured gate results, and the fact that nothing has run against the live model.
</output>
