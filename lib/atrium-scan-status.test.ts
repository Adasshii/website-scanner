import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Issue, IssuesAlt, PageResult } from "@/types/scanner";
import {
  ATRIUM_DESIGN_KEYS,
  MAX_PROBLEM_EVIDENCE_CHARS,
  deriveProblems,
  getAtriumScanStatus,
  mapScanStatus,
} from "./atrium-scan-status";
import { DESIGN_FINDING_KEYS, MAX_EVIDENCE_CHARS } from "../scanner-service/src/design-findings";

function issue(overrides: Partial<Issue> & Pick<Issue, "id" | "severity" | "impact">): Issue {
  return {
    category: "performance",
    title: `title ${overrides.id}`,
    description: `description ${overrides.id}`,
    recommendation: "fix it",
    ...overrides,
  };
}

/** An issue as designFindingsToIssues() writes it. */
function designIssue(id: string, severity: "major" | "minor", extra: Partial<Issue> = {}): Issue {
  return issue({ id, severity, impact: severity === "major" ? 8 : 3, category: "design", origin: "design-pass", ...extra });
}

/** A stored design_ai_analysis row. */
function analysis(findings: Array<{ key: string; evidenceNl?: string }>) {
  return {
    overallScore: 60,
    language: "en",
    passVersion: 2,
    findings: findings.map((f) => ({ severity: "minor", title: "t", evidence: "english evidence", ...f })),
  };
}

function page(issues: Issue[]): PageResult {
  return { issues } as unknown as PageResult;
}

describe("mapScanStatus", () => {
  it("maps every scans.status to the contract's four values", () => {
    expect(mapScanStatus("pending")).toBe("queued");
    expect(mapScanStatus("scanning")).toBe("running");
    expect(mapScanStatus("quick_done")).toBe("running");
    expect(mapScanStatus("processing")).toBe("running");
    expect(mapScanStatus("completed")).toBe("done");
    expect(mapScanStatus("failed")).toBe("failed");
  });
});

describe("deriveProblems", () => {
  it("returns an empty list for no pages", () => {
    expect(deriveProblems(null, null)).toEqual([]);
    expect(deriveProblems([], null)).toEqual([]);
  });

  it("keeps critical and major, deduplicated, critical first, then by impact; other minor issues stay out", () => {
    const pages = [
      page([
        issue({ id: "minor-1", severity: "minor", impact: 50 }),
        issue({ id: "major-low", severity: "major", impact: 3 }),
        issue({ id: "crit-a", severity: "critical", impact: 5 }),
        issue({ id: "major-high", severity: "major", impact: 9 }),
        issue({ id: "crit-a", severity: "critical", impact: 8, title: "higher impact copy" }),
        issue({ id: "info-1", severity: "info", impact: 40 }),
      ]),
    ];

    const problems = deriveProblems(pages, null);

    expect(problems.map((p) => p.key)).toEqual(["crit-a", "major-high", "major-low"]);
    expect(problems[0].title).toBe("higher impact copy");
  });

  it.each([
    ["perf-lcp-poor", { lcp: 4001, fcp: 0, tbt: 0 }],
    ["perf-fcp-poor", { lcp: 0, fcp: 3001, tbt: 0 }],
    ["perf-tbt-poor", { lcp: 0, fcp: 0, tbt: 601 }],
  ])("sends %s only when the phone measurement is poor too", (id, poor) => {
    const keys = (phoneVitals?: typeof poor) => {
      const home = { issues: [issue({ id, severity: "major", impact: 9 })], data: { phoneVitals } } as unknown as PageResult;
      return deriveProblems([home], null).map((p) => p.key);
    };
    expect(keys(poor)).toEqual([id]);
    expect(keys({ lcp: 1200, fcp: 800, tbt: 90 })).toEqual([]);
    expect(keys(undefined)).toEqual([]);
  });

  it("ignores issues from pages after the homepage", () => {
    const pages = [
      page([issue({ id: "a", severity: "major", impact: 1 })]),
      page([issue({ id: "b", severity: "critical", impact: 9 })]),
    ];
    expect(deriveProblems(pages, null).map((p) => p.key)).toEqual(["a"]);
  });

  it("uses whyItMatters as detail and falls back to description, and sends critical as major", () => {
    const pages = [
      page([
        issue({ id: "a", severity: "critical", impact: 2, whyItMatters: "costs you calls" }),
        issue({ id: "b", severity: "critical", impact: 1 }),
      ]),
    ];
    expect(deriveProblems(pages, null)).toEqual([
      { key: "a", title: "title a", detail: "costs you calls", severity: "major" },
      { key: "b", title: "title b", detail: "description b", severity: "major" },
    ]);
  });

  it("prefers the Dutch text from issues_alt when its locale is nl", () => {
    const pages = [page([issue({ id: "a", severity: "major", impact: 1, whyItMatters: "english why" })])];
    const nl: IssuesAlt = { locale: "nl", byId: { a: { title: "Trage site", whyItMatters: "Bezoekers haken af" } } };
    const en: IssuesAlt = { locale: "en", byId: { a: { title: "ignored" } } };

    expect(deriveProblems(pages, nl)).toEqual([
      { key: "a", title: "Trage site", detail: "Bezoekers haken af", severity: "major" },
    ]);
    expect(deriveProblems(pages, en)).toEqual([
      { key: "a", title: "title a", detail: "english why", severity: "major" },
    ]);
  });

  it("also sends small design findings, after the big problems, as severity minor", () => {
    const pages = [
      page([
        issue({ id: "img-alt", severity: "minor", impact: 5 }),
        designIssue("design-dated-look", "minor"),
        issue({ id: "slow", severity: "major", impact: 4 }),
        designIssue("design-no-next-step", "major"),
      ]),
    ];
    const problems = deriveProblems(pages, null);
    expect(problems.map((p) => [p.key, p.severity])).toEqual([
      ["design-no-next-step", "major"],
      ["slow", "major"],
      ["design-dated-look", "minor"],
    ]);
  });

  it("never sends a small HTML twin of a design key", () => {
    const pages = [page([issue({ id: "design-no-cta", severity: "minor", impact: 3, category: "design" })])];
    expect(deriveProblems(pages, null)).toEqual([]);
  });

  it("sends the cookie banner key only at major, as before", () => {
    expect(deriveProblems([page([designIssue("design-cookie-banner-blocking", "minor")])], null)).toEqual([]);

    const htmlCookie = issue({ id: "design-cookie-banner-blocking", severity: "major", impact: 6, category: "design" });
    const withEvidence = analysis([{ key: "design-cookie-banner-blocking", evidenceNl: "Een grote cookiemelding." }]);
    const problems = deriveProblems([page([htmlCookie])], null, withEvidence);
    expect(problems).toEqual([
      {
        key: "design-cookie-banner-blocking",
        title: "title design-cookie-banner-blocking",
        detail: "description design-cookie-banner-blocking",
        severity: "major",
      },
    ]);
  });

  it("attaches the raw Dutch evidence to a kept design pass issue, never the rewritten description", () => {
    const pages = [
      page([designIssue("design-no-next-step", "major", { description: "Rewritten by the enhancer." })]),
    ];
    const nl: IssuesAlt = { locale: "nl", byId: { "design-no-next-step": { description: "Herschreven tekst." } } };
    const stored = analysis([{ key: "design-no-next-step", evidenceNl: "Bovenaan staat geen knop om te bellen." }]);

    const [problem] = deriveProblems(pages, nl, stored);

    expect(problem.evidence).toBe("Bovenaan staat geen knop om te bellen.");
    expect(problem.detail).toBe("Herschreven tekst.");
  });

  it("gives no evidence to an issue that did not come from the design pass", () => {
    const pages = [page([issue({ id: "design-no-next-step", severity: "major", impact: 8, category: "design" })])];
    const stored = analysis([{ key: "design-no-next-step", evidenceNl: "Bovenaan staat geen knop." }]);
    const [problem] = deriveProblems(pages, null, stored);
    expect("evidence" in problem).toBe(false);
  });

  it("gives no evidence when the stored row has none, or is missing or junk", () => {
    const pages = [page([designIssue("design-cluttered", "major")])];
    for (const stored of [
      analysis([{ key: "design-cluttered" }]),
      analysis([{ key: "design-cluttered", evidenceNl: "   " }]),
      null,
      "junk",
      { findings: "not a list" },
      { overallScore: 50, issues: ["legacy sentence"] },
    ]) {
      const [problem] = deriveProblems(pages, null, stored);
      expect("evidence" in problem).toBe(false);
    }
  });

  it("caps the evidence at 400 characters", () => {
    const pages = [page([designIssue("design-cluttered", "major")])];
    const [problem] = deriveProblems(pages, null, analysis([{ key: "design-cluttered", evidenceNl: "x".repeat(900) }]));
    expect(problem.evidence).toHaveLength(MAX_PROBLEM_EVIDENCE_CHARS);
  });

  it("keeps its copy of the design keys and the evidence cap equal to the scanner's", () => {
    expect(Array.from(ATRIUM_DESIGN_KEYS).sort()).toEqual([...DESIGN_FINDING_KEYS].sort());
    expect(MAX_PROBLEM_EVIDENCE_CHARS).toBe(MAX_EVIDENCE_CHARS);
  });
});

function fakeClient(pages: PageResult[], designAiAnalysis: unknown = null, selects: string[] = []): SupabaseClient {
  const scan = {
    id: "s1",
    status: "completed",
    scores: { overall: 40 },
    pages,
    issues_alt: null,
    design_ai_analysis: designAiAnalysis,
    prospect_id: "p1",
  };
  return {
    from: (table: string) => ({
      select: (columns: string) => {
        selects.push(columns);
        return {
          eq: () => ({
            maybeSingle: async () => ({ data: table === "scans" ? scan : { owner: "atrium" }, error: null }),
          }),
        };
      },
    }),
  } as unknown as SupabaseClient;
}

describe("getAtriumScanStatus", () => {
  it("reports failed when the homepage carries a scan-error", async () => {
    const pages = [page([issue({ id: "scan-error", severity: "critical", impact: 100 })])];
    expect(await getAtriumScanStatus(fakeClient(pages), "s1")).toEqual({ status: "failed" });
  });

  it("stays done when only a later page failed, with homepage problems only", async () => {
    const pages = [
      page([issue({ id: "a", severity: "major", impact: 1 })]),
      page([
        issue({ id: "scan-error", severity: "critical", impact: 100 }),
        issue({ id: "b", severity: "critical", impact: 9 }),
      ]),
    ];
    const body = await getAtriumScanStatus(fakeClient(pages), "s1");
    expect(body?.status).toBe("done");
    expect(body?.problems?.map((p) => p.key)).toEqual(["a"]);
  });

  it("says whether the AI design pass ran", async () => {
    const pages = [page([])];
    expect((await getAtriumScanStatus(fakeClient(pages), "s1"))?.aiChecked).toBe(false);
    expect((await getAtriumScanStatus(fakeClient(pages, analysis([])), "s1"))?.aiChecked).toBe(true);
  });

  it("reads design_ai_analysis and passes its Dutch evidence through", async () => {
    const selects: string[] = [];
    const pages = [page([designIssue("design-unclear-offer", "major")])];
    const stored = analysis([{ key: "design-unclear-offer", evidenceNl: "De kop zegt alleen 'Welkom'." }]);
    const body = await getAtriumScanStatus(fakeClient(pages, stored, selects), "s1");
    expect(selects[0]).toContain("design_ai_analysis");
    expect(body?.problems).toEqual([
      {
        key: "design-unclear-offer",
        title: "title design-unclear-offer",
        detail: "description design-unclear-offer",
        severity: "major",
        evidence: "De kop zegt alleen 'Welkom'.",
      },
    ]);
  });
});
