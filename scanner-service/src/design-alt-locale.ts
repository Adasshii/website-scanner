// The alt-language text for the ten design findings on a QUICK scan.
//
// Why this module exists. On a quick scan the design pass is deliberately
// asynchronous: index.ts answers the request first and only then generates the
// findings, so the first response stays fast. The bilingual locale pipeline has
// therefore already run, over a page that did not yet carry a single design
// finding, and the issues_alt patch it produced has no entry for any of them.
// The report falls back to the stored (primary-locale) title and description,
// so an English visitor to a Dutch report read a Dutch heading and a Dutch
// evidence sentence. The full scan has never had the fault, because there the
// findings are merged into the pages BEFORE the pipeline runs.
//
// The fix is this one extra pass, over the kept design findings only, after the
// design update has been written. Everything the pipeline already translated is
// left exactly as it is.
//
// Dependency-free apart from a relative type import (the "../../types/scanner"
// form analyzer.ts uses, not the @shared/* alias, which root Vitest cannot
// resolve). That keeps the module unit-testable from the root suite without
// pulling scanner-service's Anthropic SDK graph into the test run, the same
// rationale as design-findings.ts. The model pass and both database halves are
// injected for the same reason.
import type { Issue } from "../../types/scanner";

/** One issue's language-bearing fields, as issues_alt.byId stores them. */
export type IssueOverride = {
  title?: string;
  description?: string;
  recommendation?: string;
  whyItMatters?: string;
};

/** The whole issues_alt column value: one alt locale, one patch keyed by issue id. */
export interface IssuesAltPatch {
  locale: string;
  byId: Record<string, IssueOverride>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Fold `additions` into the stored issues_alt value.
 *
 * Returns null when nothing should be written:
 *  - there is nothing to add, or
 *  - the stored row names another language. A mismatch means the row's alt
 *    language is not the one computed here; overwriting it would throw away a
 *    whole report's worth of good translations to add ten findings, so the
 *    findings are dropped instead.
 *
 * A stored id is never overwritten. The pipeline's own text wins: a design id
 * can also belong to an HTML check (design-cookie-banner-blocking is both), and
 * that card's text was already translated from the precise DOM-based source.
 */
export function mergeIssuesAlt(
  stored: unknown,
  altLocale: string,
  additions: Record<string, IssueOverride>,
): IssuesAltPatch | null {
  if (Object.keys(additions).length === 0) return null;

  const hasStored = isRecord(stored) && isRecord(stored.byId);
  if (hasStored && stored.locale !== altLocale) return null;

  const byId: Record<string, IssueOverride> = hasStored
    ? { ...(stored.byId as Record<string, IssueOverride>) }
    : {};

  let added = 0;
  for (const [id, override] of Object.entries(additions)) {
    if (id in byId) continue;
    byId[id] = override;
    added++;
  }
  if (added === 0) return null;

  return { locale: altLocale, byId };
}

export interface DesignAltLocaleDeps {
  /** Read the scan row's current issues_alt value. */
  readIssuesAlt: () => Promise<unknown>;
  /** Write the merged issues_alt value back to the scan row. */
  writeIssuesAlt: (patch: IssuesAltPatch) => Promise<void>;
  /** One alt-locale pass over these issues, keyed by issue id. */
  generateOverrides: (issues: Issue[], locale: string) => Promise<Record<string, IssueOverride>>;
}

/**
 * Translate the kept design findings into the alt locale and merge them into
 * issues_alt. Returns the patch that was written, or null when nothing was.
 *
 * The recommendation stays code-owned in both languages: the injected pass is
 * ai.ts's generateIssueOverrides, whose single rule is that a design finding's
 * approved per-locale advice wins over anything the model writes.
 */
export async function addDesignFindingsToIssuesAlt(
  designIssues: Issue[],
  altLocale: string,
  deps: DesignAltLocaleDeps,
): Promise<IssuesAltPatch | null> {
  // No finding, no model call. A scan whose ten checks all passed, or whose
  // findings were all deduped against their HTML twins, must not pay for a pass.
  if (designIssues.length === 0) return null;

  const overrides = await deps.generateOverrides(designIssues, altLocale);
  if (Object.keys(overrides).length === 0) return null;

  // Read late, not with the design update's own read: by now the Next.js side
  // has had a whole model call's worth of time to store the pipeline's
  // issues_alt, so this reads the real value rather than a null it would then
  // overwrite.
  const stored = await deps.readIssuesAlt();
  const patch = mergeIssuesAlt(stored, altLocale, overrides);
  if (!patch) return null;

  await deps.writeIssuesAlt(patch);
  return patch;
}
