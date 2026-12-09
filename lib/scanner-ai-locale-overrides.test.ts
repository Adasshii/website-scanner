/**
 * runLocaleAiPipeline: per-issue overrides (quick task 261209-u0w).
 * An English pass over an NL-primary scan must record the analyzer's English
 * title for every issue, otherwise the English report falls back to the stored
 * Dutch title. No test here reaches the network: the key is stubbed empty or
 * the transport in scanner-service/src/llm is mocked.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runLocaleAiPipeline } from "../scanner-service/src/ai";
import type { Issue, PageResult, ScanScores, ScanSummary } from "../types/scanner";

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
