/**
 * design-findings.ts: the ten-key design finding module (quick task 261208-mc7).
 * Lives in the root Vitest tree for the same reason lib/scanner-design-prompt.test.ts
 * does: the module has no package imports, so the root suite can run it without
 * pulling in scanner-service's Anthropic dependency graph.
 */
import { describe, expect, it } from "vitest";
import {
  DESIGN_FINDING_KEYS,
  DESIGN_FINDING_RECOMMENDATIONS,
  DESIGN_PASS_VERSION,
  HTML_COOKIE_ISSUE_IDS,
  MAX_DERIVED_TITLE_CHARS,
  MAX_EVIDENCE_CHARS,
  MAX_TITLE_CHARS,
  dedupeDesignFindingIssues,
  designFindingsToIssues,
  normalizeCachedDesignAnalysis,
  parseDesignAnalysis,
  toDesignLanguage,
  type DesignAnalysis,
  parseDesignAnalysisWithReport,
} from "../scanner-service/src/design-findings";
import { ISSUE_DIFFICULTY, getIssueDifficulty } from "../scanner-service/src/issue-difficulty";

// Retired names, assembled at runtime so no tracked source file contains the
// literal strings (the plan's repo-wide grep gates treat any match as a regression).
const RETIRED_POSITIONAL_KEY = ["design", "ai", "1"].join("-");
const RETIRED_COOKIE_KEY = ["cookie", "blocks", "page"].join("-");

const SCORES = {
  visualHierarchy: 60,
  whitespace: 70,
  typography: 80,
  ctaProminence: 50,
  professionalism: 90,
};

function raw(findings: unknown, scores: Record<string, unknown> = SCORES): string {
  return JSON.stringify({ ...scores, findings });
}

function found(key: string, extra: Record<string, unknown> = {}) {
  return { key, found: true, severity: "minor", title: "A title", evidence: "Some evidence.", ...extra };
}

describe("DESIGN_FINDING_KEYS", () => {
  it("has exactly ten unique design- keys, the tenth being the renamed cookie key", () => {
    expect(DESIGN_FINDING_KEYS).toHaveLength(10);
    expect(new Set(DESIGN_FINDING_KEYS).size).toBe(10);
    for (const key of DESIGN_FINDING_KEYS) expect(key.startsWith("design-")).toBe(true);
    expect(DESIGN_FINDING_KEYS[9]).toBe("design-cookie-banner-blocking");
  });

  it("exposes the DOM cookie ids the dedupe compares against", () => {
    expect(HTML_COOKIE_ISSUE_IDS).toContain("design-cookie-banner-blocking");
    expect(HTML_COOKIE_ISSUE_IDS).toContain("design-cookie-banner");
  });
});

describe("DESIGN_FINDING_RECOMMENDATIONS", () => {
  it("has a non-empty en and nl string for every key, with no em-dash", () => {
    for (const key of DESIGN_FINDING_KEYS) {
      for (const lang of ["en", "nl"] as const) {
        const text = DESIGN_FINDING_RECOMMENDATIONS[key][lang];
        expect(text.trim().length).toBeGreaterThan(0);
        expect(text).not.toContain("—");
      }
    }
  });
});

describe("toDesignLanguage", () => {
  it("returns nl only for exactly nl", () => {
    expect(toDesignLanguage("nl")).toBe("nl");
    expect(toDesignLanguage("en")).toBe("en");
    expect(toDesignLanguage(undefined)).toBe("en");
    expect(toDesignLanguage(null)).toBe("en");
    expect(toDesignLanguage("")).toBe("en");
    expect(toDesignLanguage("de")).toBe("en");
  });
});

describe("parseDesignAnalysis", () => {
  it("averages the five scores and keeps three found findings in response order", () => {
    const result = parseDesignAnalysis(
      raw([
        found("design-cluttered", { severity: "major" }),
        found("design-dated-look"),
        found("design-no-next-step"),
        { key: "design-stock-photos", found: false, severity: "minor", title: "x", evidence: "y" },
      ]),
      "en"
    );
    expect(result).not.toBeNull();
    expect(result!.overallScore).toBe(70);
    expect(result!.language).toBe("en");
    expect(result!.findings.map((f) => f.key)).toEqual([
      "design-cluttered",
      "design-dated-look",
      "design-no-next-step",
    ]);
    expect(result!.findings[0].severity).toBe("major");
  });

  it("only averages numeric scores and rounds the mean", () => {
    const result = parseDesignAnalysis(
      raw([], { visualHierarchy: 61, whitespace: "high", typography: 60 }),
      "en"
    );
    expect(result!.overallScore).toBe(61);
  });

  it("clamps the mean to 0-100", () => {
    expect(parseDesignAnalysis(raw([], { visualHierarchy: 500 }), "en")!.overallScore).toBe(100);
    expect(parseDesignAnalysis(raw([], { visualHierarchy: -40 }), "en")!.overallScore).toBe(0);
  });

  it("returns null when no score is numeric", () => {
    expect(parseDesignAnalysis(raw([found("design-cluttered")], {}), "en")).toBeNull();
  });

  it("returns null on malformed JSON instead of throwing", () => {
    expect(parseDesignAnalysis("not json at all", "en")).toBeNull();
    expect(parseDesignAnalysis("", "en")).toBeNull();
  });

  it("reads a non-array findings as none", () => {
    expect(parseDesignAnalysis(raw("nope"), "en")!.findings).toEqual([]);
    expect(parseDesignAnalysis(raw(null), "en")!.findings).toEqual([]);
    expect(parseDesignAnalysis(raw({ a: 1 }), "en")!.findings).toEqual([]);
  });

  it("ignores found:false and a missing found flag", () => {
    const result = parseDesignAnalysis(
      raw([
        { key: "design-cluttered", found: false, severity: "major", title: "t", evidence: "e" },
        { key: "design-dated-look", severity: "major", title: "t", evidence: "e" },
        { key: "design-poor-images", found: "true", severity: "major", title: "t", evidence: "e" },
      ]),
      "en"
    );
    expect(result!.findings).toEqual([]);
  });

  it("skips non-object entries", () => {
    const result = parseDesignAnalysis(raw([null, 4, "x", [], found("design-cluttered")]), "en");
    expect(result!.findings.map((f) => f.key)).toEqual(["design-cluttered"]);
  });

  it("drops an unknown key", () => {
    const result = parseDesignAnalysis(
      raw([found(RETIRED_POSITIONAL_KEY), found(RETIRED_COOKIE_KEY), found("design-cluttered")]),
      "en"
    );
    expect(result!.findings.map((f) => f.key)).toEqual(["design-cluttered"]);
  });

  it("keeps the first of a repeated key", () => {
    const result = parseDesignAnalysis(
      raw([
        found("design-cluttered", { title: "first", severity: "major" }),
        found("design-cluttered", { title: "second", severity: "minor" }),
      ]),
      "en"
    );
    expect(result!.findings).toHaveLength(1);
    expect(result!.findings[0].title).toBe("first");
  });

  it("maps critical, missing and odd severities to minor", () => {
    const result = parseDesignAnalysis(
      raw([
        found("design-cluttered", { severity: "critical" }),
        found("design-dated-look", { severity: undefined }),
        found("design-poor-images", { severity: "MAJOR" }),
        found("design-stock-photos", { severity: "major" }),
      ]),
      "en"
    );
    expect(result!.findings.map((f) => f.severity)).toEqual(["minor", "minor", "minor", "major"]);
  });

  it("drops a finding whose evidence is blank or whitespace-only", () => {
    const result = parseDesignAnalysis(
      raw([
        found("design-cluttered", { evidence: "   \n\t " }),
        found("design-dated-look", { evidence: "" }),
        found("design-poor-images", { evidence: 12 }),
      ]),
      "en"
    );
    expect(result!.findings).toEqual([]);
  });

  it("derives a blank title from the first sentence of the evidence, capped at 80 chars", () => {
    const evidence = `${"word ".repeat(40)}end. Second sentence.`;
    const result = parseDesignAnalysis(raw([found("design-cluttered", { title: "  ", evidence })]), "en");
    const title = result!.findings[0].title;
    expect(title.length).toBeGreaterThan(0);
    expect(title.length).toBeLessThanOrEqual(MAX_DERIVED_TITLE_CHARS);
    expect(title.startsWith("word word")).toBe(true);

    const short = parseDesignAnalysis(
      raw([found("design-cluttered", { title: "", evidence: "The page is busy. More text." })]),
      "en"
    );
    expect(short!.findings[0].title).toBe("The page is busy");
  });

  it("falls back to the evidence itself when its first sentence is empty", () => {
    const result = parseDesignAnalysis(
      raw([found("design-cluttered", { title: "", evidence: "... geen knop op het eerste scherm." })]),
      "nl"
    );
    const title = result!.findings[0].title;
    expect(title.length).toBeGreaterThan(0);
    expect(title.length).toBeLessThanOrEqual(MAX_DERIVED_TITLE_CHARS);
    expect(title.startsWith("...")).toBe(true);
  });

  it("caps title at 120 and evidence at 400 characters", () => {
    const result = parseDesignAnalysis(
      raw([found("design-cluttered", { title: "t".repeat(2000), evidence: "e".repeat(2000) })]),
      "en"
    );
    expect(result!.findings[0].title).toHaveLength(MAX_TITLE_CHARS);
    expect(result!.findings[0].evidence).toHaveLength(MAX_EVIDENCE_CHARS);
    expect(MAX_TITLE_CHARS).toBe(120);
    expect(MAX_EVIDENCE_CHARS).toBe(400);
  });

  it("collapses newlines and control characters to single spaces and trims", () => {
    const result = parseDesignAnalysis(
      raw([
        found("design-cluttered", {
          title: "  Line one\n\nline\ttwo\u0007three  ",
          evidence: "\u0000Start\r\nmiddle\u0085end ",
        }),
      ]),
      "en"
    );
    expect(result!.findings[0].title).toBe("Line one line two three");
    expect(result!.findings[0].evidence).toBe("Start middle end");
  });

  it("carries the requested language through", () => {
    expect(parseDesignAnalysis(raw([]), "nl")!.language).toBe("nl");
  });
});

describe("normalizeCachedDesignAnalysis", () => {
  const stored: DesignAnalysis = {
    overallScore: 64,
    language: "nl",
    passVersion: 2,
    findings: [
      {
        key: "design-cluttered",
        severity: "major",
        title: "Druk",
        evidence: "Te veel op het scherm.",
        evidenceNl: "Te veel op het scherm.",
      },
    ],
  };

  it("round-trips a new-shape row in the wanted language", () => {
    expect(normalizeCachedDesignAnalysis(stored, "nl")).toEqual(stored);
  });

  it("returns null when the stored language does not match", () => {
    expect(normalizeCachedDesignAnalysis(stored, "en")).toBeNull();
  });

  it("re-validates stored findings", () => {
    const result = normalizeCachedDesignAnalysis(
      {
        overallScore: 64,
        language: "en",
        passVersion: 2,
        findings: [
          { key: RETIRED_POSITIONAL_KEY, severity: "major", title: "x", evidence: "y" },
          { key: "design-cluttered", severity: "critical", title: "t".repeat(500), evidence: "e" },
          { key: "design-cluttered", severity: "major", title: "dup", evidence: "dup" },
          { key: "design-dated-look", severity: "major", title: "t", evidence: "  " },
        ],
      },
      "en"
    );
    expect(result!.findings).toHaveLength(1);
    expect(result!.findings[0].severity).toBe("minor");
    expect(result!.findings[0].title).toHaveLength(MAX_TITLE_CHARS);
  });

  it("clamps a stored score", () => {
    expect(normalizeCachedDesignAnalysis({ overallScore: 250, language: "en", passVersion: 2, findings: [] }, "en")!.overallScore).toBe(100);
    expect(normalizeCachedDesignAnalysis({ overallScore: -3, language: "en", passVersion: 2, findings: [] }, "en")!.overallScore).toBe(0);
  });

  it("treats a row with no findings array as a miss, so empty findings cannot renew themselves", () => {
    // A score-only hit was written straight back as a new-shape row with a fresh
    // timestamp, so the emptiness renewed itself for any domain scanned at least
    // once a day. A miss costs one model call per stale domain, once.
    const legacy = { overallScore: 61, issues: ["a sentence", "another"] };
    for (const want of ["en", "nl"] as const) {
      expect(normalizeCachedDesignAnalysis(legacy, want)).toBeNull();
    }
    expect(normalizeCachedDesignAnalysis({ overallScore: 61 }, "en")).toBeNull();
    expect(normalizeCachedDesignAnalysis({ overallScore: 61, language: "en" }, "en")).toBeNull();
    expect(normalizeCachedDesignAnalysis({ overallScore: 61, language: "en", findings: null }, "en")).toBeNull();
  });

  it("still accepts a new-shape row that genuinely found nothing", () => {
    expect(normalizeCachedDesignAnalysis({ overallScore: 88, language: "en", passVersion: 2, findings: [] }, "en")).toEqual({
      overallScore: 88,
      language: "en",
      passVersion: 2,
      findings: [],
    });
  });

  it("returns null for junk", () => {
    for (const junk of [null, undefined, "text", 42, {}, { overallScore: "sixty" }, [], { overallScore: NaN }]) {
      expect(normalizeCachedDesignAnalysis(junk, "en")).toBeNull();
    }
  });
});

describe("designFindingsToIssues", () => {
  it("maps each finding to one issue keyed on the finding key", () => {
    const analysis: DesignAnalysis = {
      overallScore: 80,
      language: "nl",
      passVersion: 2,
      findings: [
        { key: "design-no-next-step", severity: "major", title: "Geen knop", evidence: "Geen duidelijke knop." },
        { key: "design-dated-look", severity: "minor", title: "Oud", evidence: "Ziet er oud uit." },
      ],
    };
    const issues = designFindingsToIssues(analysis);
    expect(issues).toHaveLength(2);
    expect(issues[0]).toEqual({
      id: "design-no-next-step",
      category: "design",
      severity: "major",
      title: "Geen knop",
      description: "Geen duidelijke knop.",
      recommendation: DESIGN_FINDING_RECOMMENDATIONS["design-no-next-step"].nl,
      impact: 8,
      difficulty: "medium",
      origin: "design-pass",
    });
    expect(issues[1].severity).toBe("minor");
    expect(issues[1].impact).toBe(3);
    expect(issues[1].recommendation).toBe(DESIGN_FINDING_RECOMMENDATIONS["design-dated-look"].nl);
  });

  it("returns no issues for no findings", () => {
    expect(designFindingsToIssues({ overallScore: 90, language: "en", passVersion: 2, findings: [] })).toEqual([]);
  });

  it("uses the English recommendation for an English analysis", () => {
    const [issue] = designFindingsToIssues({
      overallScore: 50,
      language: "en",
      passVersion: 2,
      findings: [{ key: "design-cluttered", severity: "minor", title: "t", evidence: "e" }],
    });
    expect(issue.recommendation).toBe(DESIGN_FINDING_RECOMMENDATIONS["design-cluttered"].en);
  });
});

describe("dedupeDesignFindingIssues", () => {
  const issue = (id: string) => ({
    id,
    category: "design" as const,
    severity: "major" as const,
    title: id,
    description: id,
    recommendation: "Do the thing.",
    impact: 8,
  });

  it("drops a finding whose HTML twin is already on the page", () => {
    const ai = [issue("design-no-next-step"), issue("design-unclear-offer"), issue("design-cluttered")];
    const html = [issue("design-no-cta"), issue("design-unclear-headline")];
    expect(dedupeDesignFindingIssues(ai, html).map((i) => i.id)).toEqual(["design-cluttered"]);
  });

  it("drops the cookie finding for either DOM cookie id", () => {
    for (const htmlId of HTML_COOKIE_ISSUE_IDS) {
      const ai = [issue("design-cookie-banner-blocking"), issue("design-dated-look")];
      expect(dedupeDesignFindingIssues(ai, [issue(htmlId)]).map((i) => i.id)).toEqual(["design-dated-look"]);
    }
  });

  it("counts a call-to-action below the fold as the twin of no next step", () => {
    expect(dedupeDesignFindingIssues([issue("design-no-next-step")], [issue("design-cta-below-fold")])).toEqual([]);
  });

  it("keeps every finding when no twin is present", () => {
    const ai = [issue("design-no-next-step"), issue("design-cookie-banner-blocking")];
    expect(dedupeDesignFindingIssues(ai, [issue("design-no-nav")])).toEqual(ai);
  });

  it("keeps a finding whose evidence merely mentions cookies", () => {
    const ai = [{ ...issue("design-cluttered"), description: "The cookie notice sits beside four other blocks." }];
    expect(dedupeDesignFindingIssues(ai, [issue("design-cookie-banner")])).toEqual(ai);
  });
});

describe("design finding difficulty", () => {
  // The owner reads this as "how big a job is this". issue-difficulty.ts is the
  // one owner of it for every issue id, so the ten keys live there too, not in a
  // second map of their own.
  const expected: Record<string, "easy" | "medium" | "hard"> = {
    "design-unclear-offer": "easy",
    "design-unclear-audience": "easy",
    "design-no-next-step": "medium",
    "design-stock-photos": "hard",
    "design-poor-images": "easy",
    "design-dated-look": "hard",
    "design-cluttered": "medium",
    "design-hard-to-read": "easy",
    "design-inconsistent-style": "medium",
    "design-cookie-banner-blocking": "medium",
  };

  it("has a real entry for every one of the ten keys, not the medium fallback", () => {
    for (const key of DESIGN_FINDING_KEYS) {
      expect(Object.keys(ISSUE_DIFFICULTY)).toContain(key);
      expect(getIssueDifficulty(key)).toBe(expected[key]);
    }
  });

  it("agrees with the HTML twin, so one problem never reads as two sizes of job", () => {
    expect(getIssueDifficulty("design-no-next-step")).toBe(getIssueDifficulty("design-no-cta"));
    expect(getIssueDifficulty("design-unclear-offer")).toBe(getIssueDifficulty("design-unclear-headline"));
  });

  it("carries the difficulty onto every mapped issue", () => {
    const findings = DESIGN_FINDING_KEYS.map((key) => ({
      key,
      severity: "minor" as const,
      title: key,
      evidence: `${key} evidence.`,
    }));
    const issues = designFindingsToIssues({ overallScore: 50, language: "en", passVersion: 2, findings });
    expect(issues).toHaveLength(DESIGN_FINDING_KEYS.length);
    for (const issue of issues) {
      expect(issue.difficulty).toBe(expected[issue.id]);
    }
  });
});

describe("parseDesignAnalysisWithReport", () => {
  // Without this report, a model that renames its keys would empty every design
  // finding and look exactly like a model that found nothing. The scan log is
  // the only place that difference can show up.
  const scores = '"visualHierarchy": 70, "whitespace": 70, "typography": 70, "ctaProminence": 70, "professionalism": 70';

  it("counts what the model claimed and what survived", () => {
    const text = `{${scores}, "findings": [
      {"key": "design-no-next-step", "found": true, "title": "Geen knop", "evidence": "Geen knop op het eerste scherm."},
      {"key": "design-dated-look", "found": false}
    ]}`;
    const r = parseDesignAnalysisWithReport(text, "nl");
    expect(r.claimed).toBe(1);
    expect(r.analysis?.findings).toHaveLength(1);
    expect(r.droppedKeys).toEqual([]);
  });

  it("names a claimed finding whose key is not one of the ten", () => {
    const text = `{${scores}, "findings": [
      {"key": "design-logo-too-small", "found": true, "title": "Logo", "evidence": "Het logo is klein."}
    ]}`;
    const r = parseDesignAnalysisWithReport(text, "nl");
    expect(r.claimed).toBe(1);
    expect(r.analysis?.findings).toEqual([]);
    expect(r.droppedKeys).toEqual(["design-logo-too-small"]);
  });

  it("names a claimed finding that carries no evidence", () => {
    const text = `{${scores}, "findings": [
      {"key": "design-cluttered", "found": true, "title": "Druk", "evidence": "   "}
    ]}`;
    const r = parseDesignAnalysisWithReport(text, "nl");
    expect(r.droppedKeys).toEqual(["design-cluttered"]);
  });

  it("reports nothing claimed when the model checked all ten and found none", () => {
    const findings = DESIGN_FINDING_KEYS.map((k) => `{"key": "${k}", "found": false}`).join(",");
    const r = parseDesignAnalysisWithReport(`{${scores}, "findings": [${findings}]}`, "en");
    expect(r.claimed).toBe(0);
    expect(r.droppedKeys).toEqual([]);
    expect(r.analysis).toEqual({ overallScore: 70, language: "en", passVersion: 2, findings: [] });
  });

  it("keeps a dropped key short and on one line, because the model writes it", () => {
    // The backslash-n stays escaped, so the JSON is valid and the key itself
    // holds a newline, which is how a model would actually send one.
    const long = "x".repeat(200) + "\\nsecond line";
    const text = `{${scores}, "findings": [{"key": "${long}", "found": true, "evidence": "Iets."}]}`;
    const r = parseDesignAnalysisWithReport(text, "nl");
    expect(r.droppedKeys).toHaveLength(1);
    expect(r.droppedKeys[0].length).toBeLessThanOrEqual(40);
    expect(r.droppedKeys[0]).not.toContain("\n");
  });

  it("reports a key of its own when the claimed finding has none", () => {
    const text = `{${scores}, "findings": [{"found": true, "evidence": "Iets."}]}`;
    expect(parseDesignAnalysisWithReport(text, "nl").droppedKeys).toEqual(["(no key)"]);
  });

  it("gives the same analysis as parseDesignAnalysis", () => {
    const text = `{${scores}, "findings": [
      {"key": "design-hard-to-read", "found": true, "title": "Tekst", "evidence": "Grijs op wit."}
    ]}`;
    expect(parseDesignAnalysisWithReport(text, "nl").analysis).toEqual(parseDesignAnalysis(text, "nl"));
  });

  it("reports an unreadable answer as no analysis and nothing claimed", () => {
    const r = parseDesignAnalysisWithReport("not json", "nl");
    expect(r.analysis).toBeNull();
    expect(r.claimed).toBe(0);
    expect(r.droppedKeys).toEqual([]);
  });
});

describe("design pass v2: Dutch evidence, pass version and origin", () => {
  it("is pass version 2", () => {
    expect(DESIGN_PASS_VERSION).toBe(2);
    expect(parseDesignAnalysis(raw([]), "en")!.passVersion).toBe(2);
    expect(parseDesignAnalysis(raw([]), "nl")!.passVersion).toBe(2);
  });

  it("keeps the model's Dutch evidence on an English pass, cleaned and capped at 400", () => {
    const result = parseDesignAnalysis(
      raw([
        found("design-dated-look", { evidence: "The buttons look bevelled.", evidenceNl: "  De knoppen\nzien er\tbol uit.  " }),
        found("design-hard-to-read", { evidenceNl: "x".repeat(1000) }),
      ]),
      "en"
    );
    expect(result!.findings[0].evidence).toBe("The buttons look bevelled.");
    expect(result!.findings[0].evidenceNl).toBe("De knoppen zien er bol uit.");
    expect(result!.findings[1].evidenceNl).toHaveLength(MAX_EVIDENCE_CHARS);
  });

  it("keeps a finding with no Dutch evidence, and leaves the field out", () => {
    const result = parseDesignAnalysis(raw([found("design-cluttered", { evidenceNl: "   " })]), "en");
    expect(result!.findings).toHaveLength(1);
    expect("evidenceNl" in result!.findings[0]).toBe(false);
  });

  it("reports which kept findings came without Dutch evidence, so the scan log shows it", () => {
    const en = parseDesignAnalysisWithReport(
      raw([found("design-cluttered"), found("design-dated-look", { evidenceNl: "Ouderwetse knoppen." })]),
      "en"
    );
    expect(en.analysis!.findings).toHaveLength(2);
    expect(en.missingEvidenceNl).toEqual(["design-cluttered"]);
    expect(parseDesignAnalysisWithReport(raw([found("design-cluttered")]), "nl").missingEvidenceNl).toEqual([]);
    expect(parseDesignAnalysisWithReport("not json", "en").missingEvidenceNl).toEqual([]);
  });

  it("uses the evidence itself as the Dutch evidence on a Dutch pass", () => {
    const result = parseDesignAnalysis(
      raw([found("design-cluttered", { evidence: "Vier blokken vechten om aandacht.", evidenceNl: "Iets anders." })]),
      "nl"
    );
    expect(result!.findings[0].evidenceNl).toBe("Vier blokken vechten om aandacht.");
  });

  it("treats a cached row from another pass version as a miss", () => {
    const row = { overallScore: 70, language: "en", findings: [] };
    expect(normalizeCachedDesignAnalysis(row, "en")).toBeNull();
    expect(normalizeCachedDesignAnalysis({ ...row, passVersion: 1 }, "en")).toBeNull();
    expect(normalizeCachedDesignAnalysis({ ...row, passVersion: "2" }, "en")).toBeNull();
    expect(normalizeCachedDesignAnalysis({ ...row, passVersion: 2 }, "en")).toEqual({ ...row, passVersion: 2 });
  });

  it("carries passVersion and Dutch evidence through a cache hit and its write-back", () => {
    // A fresh parse is stored as JSON, read back on the next scan, and written
    // straight back by both scan paths. The version must survive every step,
    // or a hit would write a row with no version.
    const fresh = parseDesignAnalysis(
      raw([found("design-stock-photos", { severity: "major", evidence: "A posed handshake.", evidenceNl: "Een geposeerde handdruk." })]),
      "en"
    )!;
    const storedRow = JSON.parse(JSON.stringify(fresh));
    const hit = normalizeCachedDesignAnalysis(storedRow, "en")!;
    expect(hit.passVersion).toBe(2);
    expect(hit.findings[0].evidenceNl).toBe("Een geposeerde handdruk.");
    const writtenBack = JSON.parse(JSON.stringify(hit));
    expect(writtenBack).toEqual(storedRow);
    expect(normalizeCachedDesignAnalysis(writtenBack, "en")).toEqual(hit);
  });

  it("marks every design pass issue with origin design-pass and keeps the Dutch evidence off the issue", () => {
    const issues = designFindingsToIssues({
      overallScore: 50,
      language: "en",
      passVersion: 2,
      findings: [
        { key: "design-cluttered", severity: "minor", title: "Busy", evidence: "Four blocks.", evidenceNl: "Vier blokken." },
      ],
    });
    expect(issues[0].origin).toBe("design-pass");
    expect(issues[0].description).toBe("Four blocks.");
    expect(JSON.stringify(issues[0])).not.toContain("Vier blokken.");
  });
});

describe("advice for findings that can sit lower on the page", () => {
  it("never sends the owner to the first screen or the main photo", () => {
    for (const key of ["design-stock-photos", "design-poor-images", "design-dated-look", "design-hard-to-read", "design-inconsistent-style"] as const) {
      const { en, nl } = DESIGN_FINDING_RECOMMENDATIONS[key];
      expect(en.toLowerCase()).not.toContain("first screen");
      expect(en.toLowerCase()).not.toContain("main photo");
      expect(nl.toLowerCase()).not.toContain("eerste scherm");
      expect(nl.toLowerCase()).not.toContain("hoofdfoto");
    }
  });

  it("uses the proposed wording", () => {
    expect(DESIGN_FINDING_RECOMMENDATIONS["design-dated-look"]).toEqual({
      en: "Bring the parts of the page that look outdated up to date: calm backgrounds, simple buttons, and a layout that fills the screen.",
      nl: "Breng de delen van de pagina die er verouderd uitzien bij de tijd: rustige achtergronden, eenvoudige knoppen en een indeling die het hele scherm vult.",
    });
    expect(DESIGN_FINDING_RECOMMENDATIONS["design-stock-photos"]).toEqual({
      en: "Replace the generic photo with a picture of your own work, your people at work, or your premises.",
      nl: "Vervang de algemene foto door een foto van je eigen werk, je mensen aan het werk of je bedrijfspand.",
    });
  });
});
