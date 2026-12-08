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
  evidence: string;
}

export interface DesignAnalysis {
  overallScore: number;
  language: DesignLanguage;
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
    en: "Replace the main photo with a picture of your own work, your people at work, or your premises.",
    nl: "Vervang de hoofdfoto door een foto van je eigen werk, je mensen aan het werk of je bedrijfspand.",
  },
  "design-poor-images": {
    en: "Replace the image with a sharp version at the size it is shown, so nothing is stretched or cut off.",
    nl: "Vervang de afbeelding door een scherpe versie op het formaat waarop die wordt getoond, zodat er niets wordt uitgerekt of afgesneden.",
  },
  "design-dated-look": {
    en: "Refresh the first screen in a current style: calm backgrounds, simple buttons, and a layout that fills the screen.",
    nl: "Vernieuw het eerste scherm in een huidige stijl: rustige achtergronden, eenvoudige knoppen en een indeling die het hele scherm vult.",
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

export const MAX_TITLE_CHARS = 120;
export const MAX_EVIDENCE_CHARS = 400;
export const MAX_DERIVED_TITLE_CHARS = 80;
export const MAJOR_IMPACT = 8;
export const MINOR_IMPACT = 3;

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
function validateFindings(entries: unknown[], requireFoundFlag: boolean): DesignFinding[] {
  const taken = new Set<string>();
  const findings: DesignFinding[] = [];

  for (const entry of entries) {
    if (!isRecord(entry)) continue;
    if (requireFoundFlag && entry.found !== true) continue;

    const key = entry.key;
    if (typeof key !== "string" || !KNOWN_KEYS.has(key)) continue;
    if (taken.has(key)) continue;

    const evidence = sanitise(entry.evidence, MAX_EVIDENCE_CHARS);
    if (!evidence) continue;

    let title = sanitise(entry.title, MAX_TITLE_CHARS);
    if (!title) {
      title = evidence.split(".")[0].trim().slice(0, MAX_DERIVED_TITLE_CHARS);
    }

    taken.add(key);
    findings.push({
      key: key as DesignFindingKey,
      severity: entry.severity === "major" ? "major" : "minor",
      title,
      evidence,
    });
  }

  return findings;
}

/**
 * Parse the raw model response. The score arithmetic is unchanged from the
 * previous inline version in ai.ts: only numeric scores are averaged, none
 * means null, and the mean is rounded then clamped to 0-100. Returns null on
 * malformed JSON rather than throwing.
 */
export function parseDesignAnalysis(rawText: string, language: DesignLanguage): DesignAnalysis | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return null;
  }
  if (!isRecord(parsed)) return null;

  const scores = [
    parsed.visualHierarchy,
    parsed.whitespace,
    parsed.typography,
    parsed.ctaProminence,
    parsed.professionalism,
  ].filter((s): s is number => typeof s === "number");

  if (scores.length === 0) return null;

  const overallScore = Math.round(scores.reduce((a, b) => a + b, 0) / scores.length);

  return {
    overallScore: Math.max(0, Math.min(100, overallScore)),
    language,
    findings: Array.isArray(parsed.findings) ? validateFindings(parsed.findings, true) : [],
  };
}

/**
 * Read a cached `design_ai_analysis` row. Returns null (a cache miss) for junk
 * and for a row written in another language. A legacy row, written before
 * findings existed (`{overallScore, issues: string[]}`), keeps its score and
 * yields no findings: a legacy sentence carries no key to map onto.
 */
export function normalizeCachedDesignAnalysis(raw: unknown, wantLanguage: DesignLanguage): DesignAnalysis | null {
  if (!isRecord(raw)) return null;
  const score = raw.overallScore;
  if (typeof score !== "number" || !Number.isFinite(score)) return null;
  const overallScore = clampScore(score);

  if (Array.isArray(raw.findings)) {
    if (raw.language !== wantLanguage) return null;
    return { overallScore, language: wantLanguage, findings: validateFindings(raw.findings, false) };
  }

  return { overallScore, language: wantLanguage, findings: [] };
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
  }));
}
