# 261210-qa1 — quick scan design findings have no alt-language text

## What was wrong

On a quick scan `runLocaleAiPipeline` runs before the design findings exist, so
`issues_alt.byId` had no entry for any of the ten design keys. An English
visitor to a Dutch report read the Dutch heading and the Dutch evidence
sentence. The approved recommendation was already safe, because it is injected
per locale by `approvedDesignRecommendation`.

## What changed

One extra alt-locale pass over the kept design findings, in the background
design pass, written in a second update after the design update. The quick
response is untouched. `design_ai_analyzed_at` keeps its timing, so the design
score and the design card still arrive when they do today.

- `scanner-service/src/ai.ts`: `generateIssueOverrides` extracted from
  `runLocaleAiPipeline`. Same two model calls, same deadlines, same loop.
- `scanner-service/src/design-alt-locale.ts`: new seam owning the merge rules.
- `scanner-service/src/index.ts`: `keptDesignIssues` computed once before the
  page map; the alt pass wired after `markDone`.

## Live proof

Quick scan `b70aa903-ea6d-4b4b-9eb4-44e13c0ef26f`, arngren.net, primary `nl`,
alt `en`, design score 35, six findings kept.

| moment | design keys in `issues_alt` |
|---|---|
| right after the quick response | 0 of 31 entries |
| t+15s, `design_ai_analyzed_at` set, 6 findings in `pages` | 0 |
| t+20s | 6 |

Dutch primary unchanged, English alt written, approved English advice on every
finding.

## Left alone

The full scan path, `design-findings.ts`, `lib/i18n-helpers.ts`, the report
components and the message files.

Recorded, not fixed: `pageDataSummary` feeds the site's own title, h1 and CTA
text into `generateComprehensiveAnalysis`, so an English verdict can still
carry a Dutch phrase from a Dutch site's own words.
