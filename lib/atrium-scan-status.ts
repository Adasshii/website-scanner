// Route 3 of the Atrium contract: what a scan says, in the contract's shape.
// Problems come from the homepage's issues only (scans.pages[0].issues), because
// every approved Atrium line says "op je homepage". pages[0] is the start URL:
// discovery.ts returns it first and index.ts scans in order. Not summary.topIssues:
// the full-async path in scanner-service overwrites topIssues with the first 10
// issues in page order, unsorted and not deduplicated.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Issue, IssuesAlt, PageResult, PhoneVitals, ScanScores } from "@/types/scanner";
import { buildReportUrl } from "@/lib/draft-generator";

export type AtriumScanStatus = "queued" | "running" | "done" | "failed";

/** "critical" is sent as "major": Atrium only tells big from small. */
export type AtriumProblemSeverity = "major" | "minor";

export interface AtriumProblem {
  key: string;
  title: string;
  /** Unchanged from before severity and evidence existed, so Atrium v7 keeps working. */
  detail: string;
  /** Optional in the contract; this route always sets it. */
  severity?: AtriumProblemSeverity;
  /**
   * Design keys only: the design pass's raw Dutch evidence (what it saw), read
   * from scans.design_ai_analysis. Never the description, which the enhancer
   * rewrote without seeing the screenshot.
   */
  evidence?: string;
}

/**
 * The ten design pass keys. A copy, not an import: nothing under lib/ reaches
 * into scanner-service at runtime. lib/atrium-scan-status.test.ts keeps this
 * list equal to DESIGN_FINDING_KEYS.
 */
export const ATRIUM_DESIGN_KEYS: ReadonlySet<string> = new Set([
  "design-unclear-offer",
  "design-unclear-audience",
  "design-no-next-step",
  "design-stock-photos",
  "design-poor-images",
  "design-dated-look",
  "design-cluttered",
  "design-hard-to-read",
  "design-inconsistent-style",
  "design-cookie-banner-blocking",
]);

/** Also the id of an HTML check (analyzer.ts), so it keeps the old major-only rule. */
const COOKIE_DESIGN_KEY = "design-cookie-banner-blocking";

/** Equal to the scanner's MAX_EVIDENCE_CHARS; the test keeps them in step. */
export const MAX_PROBLEM_EVIDENCE_CHARS = 400;

export function mapScanStatus(status: string): AtriumScanStatus {
  if (status === "completed") return "done";
  if (status === "failed") return "failed";
  if (status === "pending") return "queued";
  return "running"; // scanning, quick_done, processing
}

const SEVERITY_RANK: Record<string, number> = { critical: 0, major: 1, minor: 2 };

/** Critical and major issues go to Atrium; small ones only for a design key other than the cookie key. */
function isSent(found: Issue): boolean {
  if (found.severity === "critical" || found.severity === "major") return true;
  return found.severity === "minor" && ATRIUM_DESIGN_KEYS.has(found.id) && found.id !== COOKIE_DESIGN_KEY;
}

/** key -> Dutch evidence from a stored design_ai_analysis row. Anything malformed yields nothing. */
function designEvidenceByKey(designAiAnalysis: unknown): Map<string, string> {
  const byKey = new Map<string, string>();
  if (typeof designAiAnalysis !== "object" || designAiAnalysis === null) return byKey;
  const findings = (designAiAnalysis as Record<string, unknown>).findings;
  if (!Array.isArray(findings)) return byKey;
  for (const finding of findings) {
    if (typeof finding !== "object" || finding === null) continue;
    const { key, evidenceNl } = finding as Record<string, unknown>;
    if (typeof key !== "string" || typeof evidenceNl !== "string") continue;
    const text = evidenceNl.trim();
    if (text && !byKey.has(key)) byKey.set(key, text.slice(0, MAX_PROBLEM_EVIDENCE_CHARS));
  }
  return byKey;
}

/**
 * Atrium's lines for these keys say "op een telefoon", but the issues come from
 * Lighthouse, which runs as a desktop. They go to Atrium only when the phone
 * measurement is poor too. The limits are the analyzer's own "poor" limits.
 */
const PHONE_SPEED_LIMITS: Record<string, { vital: keyof PhoneVitals; above: number }> = {
  "perf-lcp-poor": { vital: "lcp", above: 4000 },
  "perf-fcp-poor": { vital: "fcp", above: 3000 },
  "perf-tbt-poor": { vital: "tbt", above: 600 },
};

function phoneAgrees(found: Issue, phoneVitals: PhoneVitals | undefined): boolean {
  const limit = PHONE_SPEED_LIMITS[found.id];
  return !limit || (phoneVitals !== undefined && phoneVitals[limit.vital] > limit.above);
}

/**
 * The homepage's problems for Atrium, big first. Critical and major issues are
 * sent as before; small design findings (except the cookie key) are sent too,
 * so Atrium can list them as extra points. `detail` is unchanged. `severity` is
 * "major" or "minor". `evidence` is the design pass's raw Dutch evidence, and is
 * attached only when the kept issue came from the design pass (origin
 * "design-pass"), so an HTML check that shares a design key never gets it.
 */
export function deriveProblems(
  pages: PageResult[] | null,
  issuesAlt: IssuesAlt | null,
  designAiAnalysis: unknown = null
): AtriumProblem[] {
  const byId = new Map<string, Issue>();
  for (const found of pages?.[0]?.issues ?? []) {
    if (!isSent(found) || !phoneAgrees(found, pages?.[0]?.data?.phoneVitals)) continue;
    const kept = byId.get(found.id);
    if (!kept || found.impact > kept.impact) byId.set(found.id, found);
  }

  // fullScanBulk sends no locale, so the service writes Dutch into issues_alt.
  // Typed explicitly: without it, strict mode infers `{}` for the empty
  // branch and the lookups below lose their field types.
  const dutch: IssuesAlt["byId"] = issuesAlt?.locale === "nl" ? issuesAlt.byId : {};
  const evidenceByKey = designEvidenceByKey(designAiAnalysis);

  return Array.from(byId.values())
    .sort(
      (a, b) =>
        SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] || b.impact - a.impact || a.id.localeCompare(b.id)
    )
    .map((found) => {
      const nl: IssuesAlt["byId"][string] = dutch[found.id] ?? {};
      const problem: AtriumProblem = {
        key: found.id,
        title: nl.title ?? found.title,
        detail: nl.whyItMatters ?? nl.description ?? found.whyItMatters ?? found.description,
        severity: found.severity === "minor" ? "minor" : "major",
      };
      const evidence = found.origin === "design-pass" ? evidenceByKey.get(found.id) : undefined;
      if (evidence) problem.evidence = evidence;
      return problem;
    });
}

export interface AtriumScanStatusBody {
  status: AtriumScanStatus;
  score?: number;
  problems?: AtriumProblem[];
  reportUrl?: string;
  /** false when the AI design pass gave nothing: the API was down, over its limit, or its answer was unreadable. */
  aiChecked?: boolean;
}

/**
 * null when the scan does not exist or is not a scan of an Atrium prospect.
 * Public scans and scanner-owned scans stay invisible to this route.
 */
export async function getAtriumScanStatus(sb: SupabaseClient, scanId: string): Promise<AtriumScanStatusBody | null> {
  const { data: scan, error } = await sb
    .from("scans")
    .select("id, status, scores, pages, issues_alt, design_ai_analysis, prospect_id")
    .eq("id", scanId)
    .maybeSingle();
  if (error) throw error;
  if (!scan || !scan.prospect_id) return null;

  const { data: prospect, error: prospectError } = await sb
    .from("prospects")
    .select("owner")
    .eq("id", scan.prospect_id)
    .maybeSingle();
  if (prospectError) throw prospectError;
  if (!prospect || prospect.owner !== "atrium") return null;

  const status = mapScanStatus(scan.status as string);
  if (status !== "done") return { status };

  const scores = scan.scores as ScanScores | null;
  // A completed scan always carries scores. If one does not, it cannot be
  // used for an email, so report it as failed rather than break the shape.
  if (!scores) return { status: "failed" };

  // A blocked or unreachable homepage leaves nothing true to say; "failed" makes
  // Atrium retry the next day and then skip the lead.
  const pages = scan.pages as PageResult[] | null;
  if (pages?.[0]?.issues?.some((i) => i.id === "scan-error")) return { status: "failed" };

  return {
    status,
    score: scores.overall,
    problems: deriveProblems(pages, scan.issues_alt as IssuesAlt | null, scan.design_ai_analysis),
    reportUrl: buildReportUrl(scan.id as string),
    aiChecked: scan.design_ai_analysis !== null && scan.design_ai_analysis !== undefined,
  };
}
