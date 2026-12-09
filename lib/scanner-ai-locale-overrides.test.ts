/**
 * runLocaleAiPipeline: per-issue overrides (quick task 261209-u0w).
 * An English pass over an NL-primary scan must record the analyzer's English
 * title for every issue, otherwise the English report falls back to the stored
 * Dutch title. No test here reaches the network: the key is stubbed empty or
 * the transport in scanner-service/src/llm is mocked.
 *
 * Quick task 261209-un6 adds the multi-page and past-the-cap cases: every
 * distinct issue is rewritten (no cap), answers are keyed by issue id, and a
 * multi-page flat list (one id repeated per page) keeps its translations.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ISSUE_ENHANCE_BATCH_SIZE, runLocaleAiPipeline } from "../scanner-service/src/ai";
import type { Issue, PageResult, ScanScores, ScanSummary } from "../types/scanner";

// The model transport is mocked at module scope. hasLlmKey still reads the
// environment, so the no-key block below keeps driving the no-key path.
const { generateContentMock } = vi.hoisted(() => ({ generateContentMock: vi.fn() }));
vi.mock("../scanner-service/src/llm", () => ({
  hasLlmKey: () => Boolean(process.env.ANTHROPIC_API_KEY),
  generateContent: (...args: unknown[]) => generateContentMock(...args),
}));

const SCORES: ScanScores = {
  overall: 60,
  accessibility: 60,
  content: 60,
  seo: 60,
  performance: 60,
  security: 60,
  design: 60,
};

function issue(id: string, title: string): Issue {
  return {
    id,
    category: "seo",
    severity: "major",
    title,
    description: `Description for ${id}`,
    recommendation: `Recommendation for ${id}`,
    impact: 5,
  };
}

function summaryFor(issues: Issue[]): ScanSummary {
  return {
    totalPages: 1,
    totalIssues: issues.length,
    criticalIssues: 0,
    majorIssues: issues.length,
    topIssues: issues,
    verdict: "verdict",
  };
}

function pagesFor(issues: Issue[]): PageResult[] {
  return [
    {
      url: "https://example.com/",
      statusCode: 200,
      loadTimeMs: 1000,
      // The pipeline only forwards page data to the model, and these tests
      // never reach the model with a real prompt.
      data: {} as PageResult["data"],
      issues,
      scores: SCORES,
    },
  ];
}

function manyIssues(n: number): Issue[] {
  return Array.from({ length: n }, (_, i) => issue(`issue-${i + 1}`, `Issue ${i + 1} title`));
}

// The enhancement prompt and the why-it-matters prompt are told apart by their
// framing sentence. Both now ask for a JSON object, so "JSON array" no longer
// discriminates.
const ENHANCE_PROMPT = /rewriting website audit findings/;
const WHY_PROMPT = /plain-language business impact summaries/;

/** Every id="..." the prompt names, in order. */
function idsIn(prompt: string): string[] {
  return Array.from(prompt.matchAll(/id="([^"]+)"/g), (m) => m[1]);
}

function nlRewrite(id: string) {
  return {
    title: `NL titel ${id}`,
    description: `NL beschrijving ${id}`,
    recommendation: `NL advies ${id}`,
  };
}

describe("runLocaleAiPipeline issueOverrides, no key (English pass)", () => {
  beforeEach(() => {
    vi.stubEnv("ANTHROPIC_API_KEY", "");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  const issues = [
    issue("missing-h1", "Missing H1 heading"),
    issue("no-meta-description", "No meta description"),
    issue("slow-load", "Slow page load"),
  ];

  it("records the base English title for every issue id", async () => {
    const result = await runLocaleAiPipeline(
      "example.com", SCORES, summaryFor(issues), pagesFor(issues), issues, 1000, "en", 50,
    );
    expect(Object.keys(result.issueOverrides).sort()).toEqual(
      ["missing-h1", "no-meta-description", "slow-load"],
    );
    for (const i of issues) {
      expect(result.issueOverrides[i.id].title).toBe(i.title);
    }
  });

  it("records no description, recommendation or whyItMatters", async () => {
    const result = await runLocaleAiPipeline(
      "example.com", SCORES, summaryFor(issues), pagesFor(issues), issues, 1000, "en", 50,
    );
    for (const i of issues) {
      expect(Object.keys(result.issueOverrides[i.id])).toEqual(["title"]);
    }
  });
});

describe("runLocaleAiPipeline issueOverrides, mocked model (Dutch pass)", () => {
  const issues = [
    issue("missing-h1", "Missing H1 heading"),
    issue("no-meta-description", "No meta description"),
  ];
  let errorSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.stubEnv("ANTHROPIC_API_KEY", "test-key-not-real");
    errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    generateContentMock.mockReset();
    generateContentMock.mockImplementation(async ({ prompt }: { prompt: string }) => {
      if (ENHANCE_PROMPT.test(prompt)) {
        // The model rewrites issue "missing-h1" only.
        return JSON.stringify({
          "missing-h1": {
            title: "H1-kop ontbreekt",
            description: "De pagina heeft geen H1-kop.",
            recommendation: "Voeg een H1-kop toe.",
          },
        });
      }
      return "not json";
    });
  });
  afterEach(() => {
    errorSpy.mockRestore();
    vi.unstubAllEnvs();
  });

  it("keeps the rewritten Dutch title for the issue the model rewrote", async () => {
    const result = await runLocaleAiPipeline(
      "example.com", SCORES, summaryFor(issues), pagesFor(issues), issues, 1000, "nl", 500,
    );
    expect(result.issueOverrides["missing-h1"].title).toBe("H1-kop ontbreekt");
  });

  it("records the base title for an issue the model did not rewrite", async () => {
    const result = await runLocaleAiPipeline(
      "example.com", SCORES, summaryFor(issues), pagesFor(issues), issues, 1000, "nl", 500,
    );
    expect(result.issueOverrides["no-meta-description"].title).toBe("No meta description");
  });
});

describe("runLocaleAiPipeline issueOverrides, multi-page flat list (id keyed)", () => {
  let errorSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.stubEnv("ANTHROPIC_API_KEY", "test-key-not-real");
    errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    generateContentMock.mockReset();
    generateContentMock.mockImplementation(async ({ prompt }: { prompt: string }) => {
      if (ENHANCE_PROMPT.test(prompt)) {
        const answer: Record<string, unknown> = {};
        for (const id of idsIn(prompt)) answer[id] = nlRewrite(id);
        // A key the batch never asked about must be dropped by the merge.
        answer["not-an-issue"] = nlRewrite("not-an-issue");
        return JSON.stringify(answer);
      }
      if (WHY_PROMPT.test(prompt)) {
        const answer: Record<string, string> = {};
        for (const id of idsIn(prompt)) answer[id] = `NL gevolg ${id}`;
        return JSON.stringify(answer);
      }
      return "not json";
    });
  });
  afterEach(() => {
    errorSpy.mockRestore();
    vi.unstubAllEnvs();
  });

  it("translates every distinct issue of a 3-page, 20-issue scan in all four fields", async () => {
    const distinct = manyIssues(20);
    // index.ts hands the pipeline resultsWithDesign.flatMap((r) => r.issues):
    // one entry per page, so each id repeats three times.
    const flat = [...distinct, ...distinct, ...distinct];
    const result = await runLocaleAiPipeline(
      "example.com", SCORES, summaryFor(flat), pagesFor(flat), flat, 1000, "nl", 500,
    );

    expect(Object.keys(result.issueOverrides)).toHaveLength(20);
    for (const { id } of distinct) {
      expect(result.issueOverrides[id]).toEqual({
        title: `NL titel ${id}`,
        description: `NL beschrijving ${id}`,
        recommendation: `NL advies ${id}`,
        whyItMatters: `NL gevolg ${id}`,
      });
    }
    expect(result.issueOverrides["not-an-issue"]).toBeUndefined();

    const enhanceCalls = generateContentMock.mock.calls.filter(
      ([arg]) => ENHANCE_PROMPT.test((arg as { prompt: string }).prompt),
    );
    expect(enhanceCalls).toHaveLength(Math.ceil(20 / ISSUE_ENHANCE_BATCH_SIZE));
  });
});
