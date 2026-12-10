// Single owner of the ten design finding keys and everything that validates or
// maps model output for them. Dependency-free apart from a relative type
// import: this lets the module be unit-tested from the root Vitest suite
// (lib/scanner-design-findings.test.ts) without pulling scanner-service's
// Anthropic SDK dependency graph into the test run (same rationale as
// design-prompt.ts and capacity.ts).
//
// The type import is deliberately relative ("../../types/scanner"), the way
// analyzer.ts does it, and not the @shared/* alias. Root Vitest resolves only
// "@" to the repo root, so an aliased import would break the root-suite
// placement this module depends on.
//
// The prompt (design-prompt.ts) imports DESIGN_FINDING_KEYS from here and a
// test asserts the prompt names every key in this list and no other design-
// key, so the prompt and the parser cannot drift apart.
import type { Issue } from "../../types/scanner";
// issue-difficulty.ts has no package imports either, so this keeps the module
// loadable from the root Vitest suite.
import { getIssueDifficulty } from "./issue-difficulty";

/** The ten fixed finding keys, in the order the prompt lists them. */
export const DESIGN_FINDING_KEYS = [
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
] as const;

export type DesignFindingKey = (typeof DESIGN_FINDING_KEYS)[number];
export type DesignLanguage = "en" | "nl";
export type DesignFindingSeverity = "major" | "minor";

export interface DesignFinding {
  key: DesignFindingKey;
  severity: DesignFindingSeverity;
  title: string;
  /** In the scan's language; becomes the report issue's description. */
  evidence: string;
  /**
   * The same evidence in Dutch, for Atrium's first emails (spec S2). Equal to
   * `evidence` on a Dutch pass. Absent when an English pass gave none.
   */
  evidenceNl?: string;
}

export interface DesignAnalysis {
  overallScore: number;
  language: DesignLanguage;
  /** Which design pass wrote this. A cached row from another version is a miss. */
  passVersion: number;
  findings: DesignFinding[];
}

/**
 * Fixed per-key next step, written for a business owner. Owned by code, not the
 * model, so a drifting model cannot change the advice. Keyed by language so a
 * finding can never carry the wrong language's advice.
 */
export const DESIGN_FINDING_RECOMMENDATIONS: Record<DesignFindingKey, Record<DesignLanguage, string>> = {
  "design-unclear-offer": {
    en: "Put one line at the top of the homepage that names what you do and for whom, in the words a customer would use.",
    nl: "Zet bovenaan de homepage een regel die vertelt wat je doet en voor wie, in de woorden die een klant zelf gebruikt.",
  },
  "design-unclear-audience": {
    en: "Name the customers and the area you work for, right next to the line that says what you do.",
    nl: "Noem de klanten en het gebied waarvoor je werkt, direct naast de regel die vertelt wat je doet.",
  },
  "design-no-next-step": {
    en: "Add one clear button on the first screen for the step you want most, for example calling or asking for a quote.",
    nl: "Zet op het eerste scherm een duidelijke knop voor de stap die je het liefst wilt, bijvoorbeeld bellen of een prijsopgave aanvragen.",
  },
  "design-stock-photos": {
    en: "Replace the generic photo with a picture of your own work, your people at work, or your premises.",
    nl: "Vervang de algemene foto door een foto van je eigen werk, je mensen aan het werk of je bedrijfspand.",
  },
  "design-poor-images": {
    en: "Replace the image with a sharp version at the size it is shown, so nothing is stretched or cut off.",
    nl: "Vervang de afbeelding door een scherpe versie op het formaat waarop die wordt getoond, zodat er niets wordt uitgerekt of afgesneden.",
  },
  "design-dated-look": {
    en: "Bring the parts of the page that look outdated up to date: calm backgrounds, simple buttons, and a layout that fills the screen.",
    nl: "Breng de delen van de pagina die er verouderd uitzien bij de tijd: rustige achtergronden, eenvoudige knoppen en een indeling die het hele scherm vult.",
  },
  "design-cluttered": {
    en: "Pick one thing a visitor should see first, give it room, and move the rest further down the page.",
    nl: "Kies een ding dat een bezoeker als eerste moet zien, geef dat ruimte en zet de rest verder naar beneden op de pagina.",
  },
  "design-hard-to-read": {
    en: "Put text on a calm background and make it larger and darker, so it can be read at a glance.",
    nl: "Zet tekst op een rustige achtergrond en maak die groter en donkerder, zodat die in een oogopslag te lezen is.",
  },
  "design-inconsistent-style": {
    en: "Settle on one set of fonts, colours and button styles, and use it everywhere on the page.",
    nl: "Kies een set lettertypen, kleuren en knopstijlen en gebruik die overal op de pagina.",
  },
  "design-cookie-banner-blocking": {
    en: "Make the cookie notice smaller, or move it to the bottom of the screen, so the page stays visible behind it.",
    nl: "Maak de cookiemelding kleiner of zet die onderaan het scherm, zodat de pagina erachter zichtbaar blijft.",
  },
};

/** Issue ids the DOM-based HTML checks use for a cookie banner problem. */
export const HTML_COOKIE_ISSUE_IDS = ["design-cookie-banner-blocking", "design-cookie-banner"] as const;

/**
 * HTML issue ids that say the same thing as a model finding. The DOM checks read
 * the page rather than one screenshot, so they are the precise source and they
 * carry their own recommendation; when one of them is already on the page its
 * model twin is dropped. Without this the owner reads two cards for one problem,
 * and buildSummary counts it twice, because the prompt checks all ten findings on
 * every scan rather than volunteering whatever it noticed.
 */
export const DESIGN_FINDING_HTML_TWINS: Readonly<Record<string, readonly string[]>> = {
  "design-cookie-banner-blocking": HTML_COOKIE_ISSUE_IDS,
  // A call-to-action that only appears after scrolling is, on the first screen,
  // no next step at all, so design-cta-below-fold is a twin too.
  "design-no-next-step": ["design-no-cta", "design-cta-below-fold"],
  "design-unclear-offer": ["design-unclear-headline"],
};

/**
 * Drop the model findings whose HTML twin is already on the page. Compares ids
 * only: a text match over model prose written in two languages would both miss
 * phrasings and fire on an unrelated finding whose evidence mentions the word.
 */
export function dedupeDesignFindingIssues(aiIssues: Issue[], existingIssues: Issue[]): Issue[] {
  const present = new Set(existingIssues.map((iss) => iss.id));
  return aiIssues.filter((iss) => {
    const twins = DESIGN_FINDING_HTML_TWINS[iss.id];
    return !twins || !twins.some((twin) => present.has(twin));
  });
}

export const MAX_TITLE_CHARS = 120;
export const MAX_EVIDENCE_CHARS = 400;
export const MAX_DERIVED_TITLE_CHARS = 80;
export const MAJOR_IMPACT = 8;
export const MINOR_IMPACT = 3;

/**
 * Pass 2 (spec 2026-12-09): first screen plus two bands, and Dutch evidence.
 * Every row written before it reads as a cache miss, so the new pass runs.
 */
export const DESIGN_PASS_VERSION = 2;

const KNOWN_KEYS: ReadonlySet<string> = new Set(DESIGN_FINDING_KEYS);

/** "nl" only for exactly "nl"; every other value (including unknown) is English. */
export function toDesignLanguage(locale: string | undefined | null): DesignLanguage {
  return locale === "nl" ? "nl" : "en";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Model output is untrusted (T-mc7-01, T-mc7-02). Coerce to a string, collapse
 * every run of whitespace and control characters (C0, DEL, C1) to one space,
 * trim, then cap. Runs before any emptiness or length test so a whitespace-only
 * field reads as empty.
 */
function sanitise(value: unknown, maxChars: number): string {
  if (typeof value !== "string") return "";
  let out = "";
  let pendingSpace = false;
  for (const ch of value) {
    const code = ch.codePointAt(0) ?? 0;
    const isBreak = code <= 0x20 || (code >= 0x7f && code <= 0x9f) || /\s/.test(ch);
    if (isBreak) {
      pendingSpace = out.length > 0;
    } else {
      if (pendingSpace) out += " ";
      pendingSpace = false;
      out += ch;
    }
  }
  return out.slice(0, maxChars);
}

function clampScore(score: number): number {
  return Math.max(0, Math.min(100, Math.round(score)));
}

/**
 * Validate a list of raw findings in one pass. `requireFoundFlag` is true for a
 * fresh model response (only `found === true` counts) and false for a cached
 * row, where a stored finding is already-validated output with no flag to read.
 */
/** The most of a rejected key that reaches the log. The model writes it. */
const MAX_DROPPED_KEY_CHARS = 40;

/** What the model claimed, and what the rules let through. */
export interface DesignParseReport {
  /** Findings the model marked as found (every record, for a cached row). */
  claimed: number;
  /** Keys of claimed findings the rules rejected, cut short and on one line. */
  droppedKeys: string[];
  /** Keys of kept findings that came without Dutch evidence (kept anyway). */
  missingEvidenceNl: string[];
}

function describeDroppedKey(key: unknown): string {
  if (typeof key !== "string" || key.trim() === "") return "(no key)";
  return key.replace(/\s+/g, " ").trim().slice(0, MAX_DROPPED_KEY_CHARS);
}

function validateFindings(
  entries: unknown[],
  requireFoundFlag: boolean,
  language: DesignLanguage
): { findings: DesignFinding[]; report: DesignParseReport } {
  const taken = new Set<string>();
  const findings: DesignFinding[] = [];
  const droppedKeys: string[] = [];
  const missingEvidenceNl: string[] = [];
  let claimed = 0;

  for (const entry of entries) {
    if (!isRecord(entry)) continue;
    if (requireFoundFlag && entry.found !== true) continue;
    claimed += 1;

    const drop = () => droppedKeys.push(describeDroppedKey(entry.key));

    const key = entry.key;
    if (typeof key !== "string" || !KNOWN_KEYS.has(key)) { drop(); continue; }
    if (taken.has(key)) { drop(); continue; }

    const evidence = sanitise(entry.evidence, MAX_EVIDENCE_CHARS);
    if (!evidence) { drop(); continue; }

    // A Dutch pass already wrote its evidence in Dutch, so that text is the
    // Dutch evidence and the model's second copy is not trusted to match. An
    // English pass may leave it out: that costs Atrium the evidence line only,
    // never the finding. The caller logs the keys that came without it.
    const evidenceNl = language === "nl" ? evidence : sanitise(entry.evidenceNl, MAX_EVIDENCE_CHARS);
    if (!evidenceNl) missingEvidenceNl.push(key);

    let title = sanitise(entry.title, MAX_TITLE_CHARS);
    if (!title) {
      // The first sentence of the evidence, or the evidence itself when that is
      // empty (evidence that opens with a dot or an ellipsis). Never blank: the
      // evidence is non-empty by this point, and a blank title would render a
      // card with no heading and reach Atrium as a problem with no name.
      title =
        evidence.split(".")[0].trim().slice(0, MAX_DERIVED_TITLE_CHARS) ||
        evidence.slice(0, MAX_DERIVED_TITLE_CHARS);
    }

    taken.add(key);
    findings.push({
      key: key as DesignFindingKey,
      severity: entry.severity === "major" ? "major" : "minor",
      title,
      evidence,
      ...(evidenceNl ? { evidenceNl } : {}),
    });
  }

  return { findings, report: { claimed, droppedKeys, missingEvidenceNl } };
}

/**
 * Parse the raw model response. The score arithmetic is unchanged from the
 * previous inline version in ai.ts: only numeric scores are averaged, none
 * means null, and the mean is rounded then clamped to 0-100. Returns null on
 * malformed JSON rather than throwing.
 */
export function parseDesignAnalysis(rawText: string, language: DesignLanguage): DesignAnalysis | null {
  return parseDesignAnalysisWithReport(rawText, language).analysis;
}

/**
 * The same parse, plus what it threw away. A model that renames its keys would
 * empty every design finding and look exactly like a model that found nothing,
 * because both end as `findings: []`. The caller logs this report so the two
 * cases can be told apart in a scan log.
 */
export function parseDesignAnalysisWithReport(
  rawText: string,
  language: DesignLanguage
): { analysis: DesignAnalysis | null; claimed: number; droppedKeys: string[]; missingEvidenceNl: string[] } {
  const miss = { analysis: null, claimed: 0, droppedKeys: [] as string[], missingEvidenceNl: [] as string[] };
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return miss;
  }
  if (!isRecord(parsed)) return miss;

  const scores = [
    parsed.visualHierarchy,
    parsed.whitespace,
    parsed.typography,
    parsed.ctaProminence,
    parsed.professionalism,
  ].filter((s): s is number => typeof s === "number");

  if (scores.length === 0) return miss;

  const overallScore = Math.round(scores.reduce((a, b) => a + b, 0) / scores.length);
  const checked = Array.isArray(parsed.findings)
    ? validateFindings(parsed.findings, true, language)
    : { findings: [], report: { claimed: 0, droppedKeys: [], missingEvidenceNl: [] } };

  return {
    analysis: {
      overallScore: Math.max(0, Math.min(100, overallScore)),
      language,
      passVersion: DESIGN_PASS_VERSION,
      findings: checked.findings,
    },
    claimed: checked.report.claimed,
    droppedKeys: checked.report.droppedKeys,
    missingEvidenceNl: checked.report.missingEvidenceNl,
  };
}

/**
 * Read a cached `design_ai_analysis` row. Returns null (a cache miss) for junk,
 * for a row written in another language, for a row from another pass version,
 * and for a legacy row written before findings existed.
 */
export function normalizeCachedDesignAnalysis(raw: unknown, wantLanguage: DesignLanguage): DesignAnalysis | null {
  if (!isRecord(raw)) return null;
  const score = raw.overallScore;
  if (typeof score !== "number" || !Number.isFinite(score)) return null;
  const overallScore = clampScore(score);

  // A row with no findings array was written before the ten keys existed. It is a
  // MISS, not a score-only hit. A hit is written straight back by both scan paths
  // with a fresh design_ai_analyzed_at, so a score-only hit turned the empty
  // findings into a new-shape row that renewed itself: any domain scanned at least
  // once a day would never show a design finding again. A miss costs one model
  // call per stale domain, once, and the score is regenerated with it.
  if (!Array.isArray(raw.findings)) return null;
  if (raw.language !== wantLanguage) return null;
  // Rows from pass 1 saw only the first screen and carry no Dutch evidence.
  // The cache query already filters on the version; this keeps a row that
  // slips past it from being reused.
  if (raw.passVersion !== DESIGN_PASS_VERSION) return null;

  return {
    overallScore,
    language: wantLanguage,
    passVersion: DESIGN_PASS_VERSION,
    findings: validateFindings(raw.findings, false, wantLanguage).findings,
  };
}

/** One report issue per finding. Id, recommendation and impact are never model-controlled. */
export function designFindingsToIssues(analysis: DesignAnalysis): Issue[] {
  return analysis.findings.map((finding) => ({
    id: finding.key,
    category: "design" as const,
    severity: finding.severity,
    title: finding.title,
    description: finding.evidence,
    recommendation: DESIGN_FINDING_RECOMMENDATIONS[finding.key][analysis.language],
    impact: finding.severity === "major" ? MAJOR_IMPACT : MINOR_IMPACT,
    // analyzer.ts and mobile.ts stamp their own issues; these are merged in later
    // in index.ts, so without this line every design finding reached the owner
    // with no idea how big a job it is, and none could ever read as an easy win.
    difficulty: getIssueDifficulty(finding.key),
    // Lets lib/atrium-scan-status.ts attach the raw Dutch evidence to this
    // issue only. An HTML check with the same id (the cookie banner) never
    // carries it, so it never gets evidence the model wrote.
    origin: "design-pass" as const,
  }));
}
