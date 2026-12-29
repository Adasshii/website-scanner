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
import {
  ISSUE_ENHANCE_BATCH_SIZE,
  enhanceIssueDescriptions,
  generateIssueOverrides,
  runLocaleAiPipeline,
} from "../scanner-service/src/ai";
import {
  DESIGN_FINDING_KEYS,
  DESIGN_FINDING_RECOMMENDATIONS,
  type DesignFindingKey,
} from "../scanner-service/src/design-findings";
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

/** A design finding as the code writes it: the approved heading is the title. */
function designIssue(key: string, title: string): Issue {
  return {
    id: key,
    category: "design",
    severity: "major",
    title,
    description: `Approved description for ${key}`,
    recommendation: `Approved recommendation for ${key}`,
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

function enRewrite(id: string) {
  return {
    description: `EN description ${id}`,
    recommendation: `EN recommendation ${id}`,
  };
}

/**
 * The mocked model, routed by prompt. The enhancement answer is an object keyed
 * by every id the prompt names (plus one bogus key the merge must drop); Dutch
 * prompts get a title too, English prompts only when `englishTitles` is set (a
 * model that volunteers a title for every id, whatever the prompt says).
 * `failOn` rejects, and `hangOn` never settles, for any enhancement prompt
 * naming that id.
 */
function routedModel(opts: { failOn?: string; hangOn?: string; englishTitles?: boolean } = {}) {
  return async ({ prompt }: { prompt: string }): Promise<string> => {
    if (ENHANCE_PROMPT.test(prompt)) {
      if (opts.failOn && prompt.includes(`id="${opts.failOn}"`)) throw new Error("provider unavailable");
      if (opts.hangOn && prompt.includes(`id="${opts.hangOn}"`)) return new Promise<string>(() => {});
      const dutch = /natural business Dutch/.test(prompt);
      const answer: Record<string, unknown> = {};
      const en = (id: string) =>
        opts.englishTitles ? { title: `EN title ${id}`, ...enRewrite(id) } : enRewrite(id);
      for (const id of idsIn(prompt)) answer[id] = dutch ? nlRewrite(id) : en(id);
      // A key the batch never asked about must be dropped by the merge.
      answer["not-an-issue"] = dutch ? nlRewrite("not-an-issue") : en("not-an-issue");
      return JSON.stringify(answer);
    }
    if (WHY_PROMPT.test(prompt)) {
      const answer: Record<string, string> = {};
      for (const id of idsIn(prompt)) answer[id] = `NL gevolg ${id}`;
      return JSON.stringify(answer);
    }
    return "not json";
  };
}

/**
 * A model that fails the way a real one does. It answers in the language the
 * prompt NAMES; when the prompt names none, it echoes the language of its input
 * (the stored title and description it was handed). That is the live defect on
 * a Dutch-primary scan: a design finding's Dutch text went in with no target
 * language and came back Dutch. Routing reads the same literals the prompts
 * carry, exactly as routedModel does for Dutch.
 */
function mirroringModel() {
  return async ({ prompt }: { prompt: string }): Promise<string> => {
    if (ENHANCE_PROMPT.test(prompt)) {
      const dutch = /natural business Dutch/.test(prompt);
      const english = /natural business English/.test(prompt);
      const answer: Record<string, unknown> = {};
      const entry = /id="([^"]+)" \[[^\]]+\] "([^"]+)"\n\s+Description: ([^\n]*)/g;
      for (const m of Array.from(prompt.matchAll(entry))) {
        const [, id, inputTitle, inputDescription] = m;
        if (dutch) answer[id] = nlRewrite(id);
        else if (english) answer[id] = { title: `EN title ${id}`, ...enRewrite(id) };
        else answer[id] = { title: inputTitle, description: inputDescription, recommendation: `echo ${id}` };
      }
      return JSON.stringify(answer);
    }
    if (WHY_PROMPT.test(prompt)) {
      const dutch = /natural business Dutch/.test(prompt);
      const english = /natural business English/.test(prompt);
      const answer: Record<string, string> = {};
      for (const m of Array.from(prompt.matchAll(/id="([^"]+)" title="([^"]+)"/g))) {
        const [, id, inputTitle] = m;
        answer[id] = dutch ? `NL gevolg ${id}` : english ? `EN impact ${id}` : inputTitle;
      }
      return JSON.stringify(answer);
    }
    return "not json";
  };
}

function enhancePromptCalls(): number {
  return generateContentMock.mock.calls.filter(
    ([arg]) => ENHANCE_PROMPT.test((arg as { prompt: string }).prompt),
  ).length;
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
    generateContentMock.mockImplementation(routedModel());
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

    expect(enhancePromptCalls()).toBe(Math.ceil(20 / ISSUE_ENHANCE_BATCH_SIZE));
  });
});

describe.each(["nl", "en"] as const)("past the old cap, single page (%s pass)", (locale) => {
  let errorSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.stubEnv("ANTHROPIC_API_KEY", "test-key-not-real");
    errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    generateContentMock.mockReset();
    generateContentMock.mockImplementation(routedModel());
  });
  afterEach(() => {
    errorSpy.mockRestore();
    vi.unstubAllEnvs();
  });

  it("translates the 30th issue, past the old 25 (nl) and 15 (en) caps", async () => {
    const issues = manyIssues(30);
    const result = await runLocaleAiPipeline(
      "example.com", SCORES, summaryFor(issues), pagesFor(issues), issues, 1000, locale, 500,
    );
    const last = result.issueOverrides["issue-30"];
    if (locale === "nl") {
      expect(last.title).toBe("NL titel issue-30");
      expect(last.description).toBe("NL beschrijving issue-30");
      expect(last.recommendation).toBe("NL advies issue-30");
    } else {
      // The routed model sends no English title here, so the analyzer's own
      // title is the fallback: a missing title never leaves a card headless.
      expect(last.title).toBe("Issue 30 title");
      expect(last.description).toBe("EN description issue-30");
      expect(last.recommendation).toBe("EN recommendation issue-30");
    }
  });
});

/** The prompt of every enhancement call, in call order. */
function enhancePrompts(): string[] {
  return generateContentMock.mock.calls
    .map(([arg]) => (arg as { prompt: string }).prompt)
    .filter((p) => ENHANCE_PROMPT.test(p));
}

describe("English pass: plain-language headings", () => {
  let errorSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.stubEnv("ANTHROPIC_API_KEY", "test-key-not-real");
    errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    generateContentMock.mockReset();
    generateContentMock.mockImplementation(routedModel({ englishTitles: true }));
  });
  afterEach(() => {
    errorSpy.mockRestore();
    vi.unstubAllEnvs();
  });

  it("asks the English pass for a short plain-language title, 60 characters at most", async () => {
    const issues = [issue("missing-h1", "Missing H1 heading")];
    await runLocaleAiPipeline(
      "example.com", SCORES, summaryFor(issues), pagesFor(issues), issues, 1000, "en", 500,
    );
    const prompts = enhancePrompts();
    expect(prompts).toHaveLength(1);
    expect(prompts[0]).toMatch(/short plain-language title \(max 60 characters\)/);
    expect(prompts[0]).toMatch(/"title": "<short plain-language title>"/);
  });

  it("records the model's plain title for an ordinary issue", async () => {
    const issues = [
      issue("missing-h1", "Missing H1 heading"),
      issue("color-contrast", "Elements must meet minimum color contrast ratio thresholds"),
    ];
    const result = await runLocaleAiPipeline(
      "example.com", SCORES, summaryFor(issues), pagesFor(issues), issues, 1000, "en", 500,
    );
    expect(result.issueOverrides["missing-h1"].title).toBe("EN title missing-h1");
    expect(result.issueOverrides["color-contrast"].title).toBe("EN title color-contrast");
  });
});

describe("English pass: the prompt carries no title guard", () => {
  let errorSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.stubEnv("ANTHROPIC_API_KEY", "test-key-not-real");
    errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    generateContentMock.mockReset();
    generateContentMock.mockImplementation(routedModel({ englishTitles: true }));
  });
  afterEach(() => {
    errorSpy.mockRestore();
    vi.unstubAllEnvs();
  });

  it("carries no marker and no keep-sentence for a batch with a design finding, and still asks for a plain title", async () => {
    const issues = [
      designIssue("design-cluttered", "Too much on the page"),
      issue("missing-h1", "Missing H1 heading"),
    ];
    await runLocaleAiPipeline(
      "example.com", SCORES, summaryFor(issues), pagesFor(issues), issues, 1000, "en", 500,
    );
    const [prompt] = enhancePrompts();
    expect(prompt).toContain('id="design-cluttered"');
    expect(prompt).not.toContain("[keeps its own title]");
    expect(prompt).not.toMatch(/already have an approved heading/);
    expect(prompt).toMatch(/short plain-language title \(max 60 characters\)/);
    expect(prompt).toMatch(/"title": "<short plain-language title>"/);
  });
});

describe("Dutch pass: design findings are rewritten like every other issue", () => {
  let errorSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.stubEnv("ANTHROPIC_API_KEY", "test-key-not-real");
    errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    generateContentMock.mockReset();
    generateContentMock.mockImplementation(routedModel());
  });
  afterEach(() => {
    errorSpy.mockRestore();
    vi.unstubAllEnvs();
  });

  it("yields the model's Dutch title for a design finding", async () => {
    const issues = [
      designIssue("design-unclear-offer", "Your offer is hard to find"),
      issue("missing-h1", "Missing H1 heading"),
    ];
    const result = await runLocaleAiPipeline(
      "example.com", SCORES, summaryFor(issues), pagesFor(issues), issues, 1000, "nl", 500,
    );
    expect(result.issueOverrides["design-unclear-offer"].title).toBe("NL titel design-unclear-offer");
    expect(result.issueOverrides["missing-h1"].title).toBe("NL titel missing-h1");
  });

  it("keeps the Dutch prompt text, with no marker and no English title sentence", async () => {
    const issues = [
      designIssue("design-unclear-offer", "Your offer is hard to find"),
      issue("missing-h1", "Missing H1 heading"),
    ];
    await runLocaleAiPipeline(
      "example.com", SCORES, summaryFor(issues), pagesFor(issues), issues, 1000, "nl", 500,
    );
    const [prompt] = enhancePrompts();
    expect(prompt).toContain(" Also provide a short Dutch title (max 60 characters).");
    expect(prompt).toContain(
      '{"title": "<short Dutch title>", "description": "<plain Dutch description>", "recommendation": "<plain Dutch recommendation>"}',
    );
    expect(prompt).not.toContain("[keeps its own title]");
    expect(prompt).not.toMatch(/already have an approved heading/);
    expect(prompt).not.toContain("plain-language title");
  });
});

describe("approved design recommendations: every key, both locales", () => {
  let errorSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.stubEnv("ANTHROPIC_API_KEY", "test-key-not-real");
    errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    generateContentMock.mockReset();
    generateContentMock.mockImplementation(routedModel({ englishTitles: true }));
  });
  afterEach(() => {
    errorSpy.mockRestore();
    vi.unstubAllEnvs();
  });

  // Read from the exported list, so an eleventh key is covered with no edit here.
  const designs = () => DESIGN_FINDING_KEYS.map((key) => dutchStoredDesignIssue(key));

  it("English pass over Dutch-primary originals: approved English advice, model's translated title", async () => {
    const issues = [...designs(), issue("missing-h1", "Missing H1 heading")];
    expect(issues.length).toBeLessThanOrEqual(ISSUE_ENHANCE_BATCH_SIZE);
    const result = await runLocaleAiPipeline(
      "example.com", SCORES, summaryFor(issues), pagesFor(issues), issues, 1000, "en", 500,
    );
    for (const key of DESIGN_FINDING_KEYS) {
      // Vacuity guard: a locale assertion must not pass because both share a string.
      expect(DESIGN_FINDING_RECOMMENDATIONS[key].en).not.toBe(DESIGN_FINDING_RECOMMENDATIONS[key].nl);
      const o = result.issueOverrides[key];
      expect(o.recommendation).toBe(DESIGN_FINDING_RECOMMENDATIONS[key].en);
      expect(o.title).toBe(`EN title ${key}`);
      expect(o.description).toBe(`EN description ${key}`);
    }
    expect(result.issueOverrides["missing-h1"].recommendation).toBe("EN recommendation missing-h1");
  });

  it("primary Dutch pass: approved Dutch advice, not the model's rewrite", async () => {
    generateContentMock.mockImplementation(routedModel());
    const issues = [...designs(), issue("missing-h1", "Missing H1 heading")];
    const result = await runLocaleAiPipeline(
      "example.com", SCORES, summaryFor(issues), pagesFor(issues), issues, 1000, "nl", 500,
    );
    for (const key of DESIGN_FINDING_KEYS) {
      const o = result.issueOverrides[key];
      expect(o.recommendation).toBe(DESIGN_FINDING_RECOMMENDATIONS[key].nl);
      expect(o.recommendation).not.toBe(`NL advies ${key}`);
      expect(o.title).toBe(`NL titel ${key}`);
      expect(o.description).toBe(`NL beschrijving ${key}`);
    }
    expect(result.issueOverrides["missing-h1"].recommendation).toBe("NL advies missing-h1");
  });

  it("a failed enhancement batch still records the approved English advice", async () => {
    generateContentMock.mockImplementation(routedModel({ failOn: "design-unclear-offer" }));
    const issues = [dutchStoredDesignIssue("design-unclear-offer")];
    const result = await runLocaleAiPipeline(
      "example.com", SCORES, summaryFor(issues), pagesFor(issues), issues, 1000, "en", 500,
    );
    expect(result.issueOverrides["design-unclear-offer"].recommendation).toBe(
      DESIGN_FINDING_RECOMMENDATIONS["design-unclear-offer"].en,
    );
  });
});

describe("one bad batch costs only its own issues", () => {
  let errorSpy: ReturnType<typeof vi.spyOn>;
  const issues = manyIssues(20);

  beforeEach(() => {
    vi.stubEnv("ANTHROPIC_API_KEY", "test-key-not-real");
    errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    generateContentMock.mockReset();
  });
  afterEach(() => {
    errorSpy.mockRestore();
    vi.unstubAllEnvs();
  });

  function expectFirstBatchOnly(result: Awaited<ReturnType<typeof runLocaleAiPipeline>>) {
    // Batch one is ids 1 to 15: translated.
    for (let n = 1; n <= ISSUE_ENHANCE_BATCH_SIZE; n++) {
      const o = result.issueOverrides[`issue-${n}`];
      expect(o.description).toBe(`NL beschrijving issue-${n}`);
      expect(o.recommendation).toBe(`NL advies issue-${n}`);
    }
    // Batch two is ids 16 to 20: base title kept, no rewrite recorded.
    for (let n = ISSUE_ENHANCE_BATCH_SIZE + 1; n <= 20; n++) {
      const o = result.issueOverrides[`issue-${n}`];
      expect(o.title).toBe(`Issue ${n} title`);
      expect(o.description).toBeUndefined();
      expect(o.recommendation).toBeUndefined();
    }
  }

  it("a rejecting batch leaves the other batch translated and does not throw", async () => {
    generateContentMock.mockImplementation(routedModel({ failOn: "issue-20" }));
    const result = await runLocaleAiPipeline(
      "example.com", SCORES, summaryFor(issues), pagesFor(issues), issues, 1000, "nl", 500,
    );
    expectFirstBatchOnly(result);
  });

  it("a hanging batch is cut off by its own deadline, not the outer budget", async () => {
    // Budget 1000ms puts the batch deadline at 800ms, inside the outer race.
    // Without the per-batch deadline the outer race fires and nothing is
    // translated at all.
    generateContentMock.mockImplementation(routedModel({ hangOn: "issue-20" }));
    const result = await runLocaleAiPipeline(
      "example.com", SCORES, summaryFor(issues), pagesFor(issues), issues, 1000, "nl", 1000,
    );
    expectFirstBatchOnly(result);
  });
});

describe("enhanceIssueDescriptions full-length contract", () => {
  let errorSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.stubEnv("ANTHROPIC_API_KEY", "test-key-not-real");
    errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    generateContentMock.mockReset();
    generateContentMock.mockImplementation(routedModel());
  });
  afterEach(() => {
    errorSpy.mockRestore();
    vi.unstubAllEnvs();
  });

  it("returns one entry per input entry, in order, with every occurrence rewritten", async () => {
    const distinct = manyIssues(20);
    const flat = [...distinct, ...distinct, ...distinct];
    const out = await enhanceIssueDescriptions(flat, "nl", 500);

    expect(out).toHaveLength(60);
    expect(out.map((i) => i.id)).toEqual(flat.map((i) => i.id));
    for (const i of out) {
      expect(i.title).toBe(`NL titel ${i.id}`);
      expect(i.description).toBe(`NL beschrijving ${i.id}`);
      expect(i.recommendation).toBe(`NL advies ${i.id}`);
    }
  });

  it("returns the approved English recommendation for a design finding stored in Dutch", async () => {
    const key: DesignFindingKey = "design-unclear-offer";
    const out = await enhanceIssueDescriptions([dutchStoredDesignIssue(key), issue("missing-h1", "H1")], "en", 500);
    expect(out).toHaveLength(2);
    expect(out.map((i) => i.id)).toEqual([key, "missing-h1"]);
    expect(out[0].recommendation).toBe(DESIGN_FINDING_RECOMMENDATIONS[key].en);
    expect(out[1].recommendation).toBe("EN recommendation missing-h1");
  });

  it("returns the approved recommendation for a design finding even when its batch fails", async () => {
    const key: DesignFindingKey = "design-unclear-offer";
    generateContentMock.mockReset();
    generateContentMock.mockRejectedValue(new Error("provider unavailable"));
    const out = await enhanceIssueDescriptions([dutchStoredDesignIssue(key)], "en", 500);
    expect(out).toHaveLength(1);
    expect(out[0].recommendation).toBe(DESIGN_FINDING_RECOMMENDATIONS[key].en);
  });

  it("returns the input untouched when every batch fails", async () => {
    generateContentMock.mockReset();
    generateContentMock.mockRejectedValue(new Error("provider unavailable"));
    const flat = [...manyIssues(20), ...manyIssues(20)];
    const out = await enhanceIssueDescriptions(flat, "nl", 500);
    expect(out).toHaveLength(40);
    expect(out).toEqual(flat);
  });
});

/**
 * A design finding as a Dutch-primary scan stored it: the model's own Dutch
 * title and evidence for that site, plus the REAL approved Dutch recommendation.
 */
function dutchStoredDesignIssue(key: DesignFindingKey): Issue {
  return {
    id: key,
    category: "design",
    severity: "major",
    title: `Titel van deze scan ${key}`,
    description: `Bewijs van deze scan ${key}`,
    recommendation: DESIGN_FINDING_RECOMMENDATIONS[key].nl,
    impact: 5,
  };
}

describe("tracer: one design key, English pass over a Dutch-primary scan", () => {
  let errorSpy: ReturnType<typeof vi.spyOn>;
  const KEY: DesignFindingKey = "design-unclear-offer";

  beforeEach(() => {
    vi.stubEnv("ANTHROPIC_API_KEY", "test-key-not-real");
    errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    generateContentMock.mockReset();
    generateContentMock.mockImplementation(routedModel({ englishTitles: true }));
  });
  afterEach(() => {
    errorSpy.mockRestore();
    vi.unstubAllEnvs();
  });

  it("records the approved English recommendation, not the model's rewrite", async () => {
    const issues = [dutchStoredDesignIssue(KEY)];
    const result = await runLocaleAiPipeline(
      "example.com", SCORES, summaryFor(issues), pagesFor(issues), issues, 1000, "en", 500,
    );
    const o = result.issueOverrides[KEY];
    expect(o.recommendation).toBe(DESIGN_FINDING_RECOMMENDATIONS[KEY].en);
    expect(o.recommendation).not.toBe(`EN recommendation ${KEY}`);
    // Not a blanket skip: the description is still the model's rewrite.
    expect(o.description).toBe(`EN description ${KEY}`);
  });

  it("translates the title instead of keeping the stored Dutch one", async () => {
    const issues = [dutchStoredDesignIssue(KEY)];
    const result = await runLocaleAiPipeline(
      "example.com", SCORES, summaryFor(issues), pagesFor(issues), issues, 1000, "en", 500,
    );
    const o = result.issueOverrides[KEY];
    expect(o.title).toBe(`EN title ${KEY}`);
    expect(o.title).not.toBe(issues[0].title);
    expect(o.description).toBe(`EN description ${KEY}`);
  });
});

describe("English passes name English as the target language", () => {
  let errorSpy: ReturnType<typeof vi.spyOn>;
  const KEY: DesignFindingKey = "design-unclear-offer";

  beforeEach(() => {
    vi.stubEnv("ANTHROPIC_API_KEY", "test-key-not-real");
    errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    generateContentMock.mockReset();
    generateContentMock.mockImplementation(mirroringModel());
  });
  afterEach(() => {
    errorSpy.mockRestore();
    vi.unstubAllEnvs();
  });

  describe("enhancement prompt", () => {
    it("writes an English title for a design finding stored in Dutch", async () => {
      const issues = [dutchStoredDesignIssue(KEY)];
      const result = await runLocaleAiPipeline(
        "example.com", SCORES, summaryFor(issues), pagesFor(issues), issues, 1000, "en", 500,
      );
      const o = result.issueOverrides[KEY];
      expect(o.title).toBe(`EN title ${KEY}`);
      expect(o.title).not.toBe(issues[0].title);
      expect(o.description).toBe(`EN description ${KEY}`);
    });

    it("still writes an English title for an analyzer issue stored in English", async () => {
      const issues = [issue("missing-h1", "Missing main heading")];
      const result = await runLocaleAiPipeline(
        "example.com", SCORES, summaryFor(issues), pagesFor(issues), issues, 1000, "en", 500,
      );
      // English in, English out, whether the model echoes its input (no language
      // named) or answers to the English instruction. Green before and after the
      // fix: it pins that naming English does not break the case that already worked.
      expect(["Missing main heading", "EN title missing-h1"]).toContain(
        result.issueOverrides["missing-h1"].title,
      );
    });

    it("tells the model to translate and carries the carve-out list", async () => {
      const issues = [dutchStoredDesignIssue(KEY)];
      await runLocaleAiPipeline(
        "example.com", SCORES, summaryFor(issues), pagesFor(issues), issues, 1000, "en", 500,
      );
      const prompts = enhancePrompts();
      expect(prompts).toHaveLength(1);
      expect(prompts[0]).toContain("natural business English");
      expect(prompts[0]).toContain("translate it into English rather than echoing it back");
      expect(prompts[0]).toContain(
        "Do not translate code, HTML tags, CSS selectors, file names, brand names, or quoted attribute values",
      );
      expect(prompts[0]).not.toContain("natural business Dutch");
    });

    it("leaves the Dutch prompt on its Dutch sentence", async () => {
      const issues = [issue("missing-h1", "Missing main heading")];
      await runLocaleAiPipeline(
        "example.com", SCORES, summaryFor(issues), pagesFor(issues), issues, 1000, "nl", 500,
      );
      const prompts = enhancePrompts();
      expect(prompts).toHaveLength(1);
      expect(prompts[0]).toContain(
        "LANGUAGE: Rewrite the title, description, and recommendation in natural business Dutch. No Anglicisms where a Dutch word fits. Do not translate code, HTML tags, CSS selectors, file names, brand names, or quoted attribute values \u2014 leave them as-is.",
      );
      expect(prompts[0]).not.toContain("natural business English");
    });
  });

  describe("why-it-matters prompt", () => {
    const whyPrompts = (): string[] =>
      generateContentMock.mock.calls
        .map(([arg]) => (arg as { prompt: string }).prompt)
        .filter((p) => WHY_PROMPT.test(p));

    it("writes an English impact sentence for a design finding titled in Dutch", async () => {
      const issues = [dutchStoredDesignIssue(KEY)];
      const result = await runLocaleAiPipeline(
        "example.com", SCORES, summaryFor(issues), pagesFor(issues), issues, 1000, "en", 500,
      );
      const o = result.issueOverrides[KEY];
      expect(o.whyItMatters).toBe(`EN impact ${KEY}`);
      expect(o.whyItMatters).not.toBe(issues[0].title);
    });

    it("still writes an English impact sentence for an analyzer issue titled in English", async () => {
      const issues = [issue("missing-h1", "Missing main heading")];
      const result = await runLocaleAiPipeline(
        "example.com", SCORES, summaryFor(issues), pagesFor(issues), issues, 1000, "en", 500,
      );
      // English in, English out, with or without the instruction: green before and after.
      expect(["Missing main heading", "EN impact missing-h1"]).toContain(
        result.issueOverrides["missing-h1"].whyItMatters,
      );
    });

    it("leaves the Dutch prompt on its Dutch sentence", async () => {
      const issues = [issue("missing-h1", "Missing main heading")];
      await runLocaleAiPipeline(
        "example.com", SCORES, summaryFor(issues), pagesFor(issues), issues, 1000, "nl", 500,
      );
      const prompts = whyPrompts();
      expect(prompts).toHaveLength(1);
      expect(prompts[0]).toContain(
        "LANGUAGE: Write each one-sentence impact in natural business Dutch. No Anglicisms where a Dutch word fits.",
      );
      expect(prompts[0]).not.toContain("natural business English");
    });
  });
});

/**
 * generateIssueOverrides: the per-issue half of the pipeline on its own.
 *
 * The quick scan's background design pass needs the alt-language text for the
 * ten design findings only, long after the full pipeline has run. It must not
 * pay for a second executive summary, cost estimate or quick-win list to get
 * it, and it must obey the same recommendation rule.
 */
describe("generateIssueOverrides (design findings after the pipeline)", () => {
  const KEY: DesignFindingKey = "design-unclear-offer";
  const ANALYSIS_PROMPT = /executive summary/i;

  beforeEach(() => {
    vi.stubEnv("ANTHROPIC_API_KEY", "test-key");
    generateContentMock.mockReset();
    generateContentMock.mockImplementation(mirroringModel());
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("writes English title, description, impact and the approved English advice", async () => {
    const issues = [dutchStoredDesignIssue(KEY)];
    const overrides = await generateIssueOverrides("example.nl", issues, "en", 500);

    expect(overrides[KEY]).toEqual({
      title: `EN title ${KEY}`,
      description: `EN description ${KEY}`,
      recommendation: DESIGN_FINDING_RECOMMENDATIONS[KEY].en,
      whyItMatters: `EN impact ${KEY}`,
    });
    // Not the Dutch text the scan stored.
    expect(overrides[KEY].title).not.toBe(issues[0].title);
    expect(overrides[KEY].description).not.toBe(issues[0].description);
    expect(overrides[KEY].recommendation).not.toBe(issues[0].recommendation);
  });

  it("keeps the approved advice when the model pass fails outright", async () => {
    generateContentMock.mockImplementation(async () => {
      throw new Error("provider unavailable");
    });
    const overrides = await generateIssueOverrides(
      "example.nl",
      [dutchStoredDesignIssue(KEY)],
      "en",
      500,
    );
    expect(overrides[KEY].recommendation).toBe(DESIGN_FINDING_RECOMMENDATIONS[KEY].en);
  });

  it("asks for no verdict, cost estimate or quick wins", async () => {
    await generateIssueOverrides("example.nl", [dutchStoredDesignIssue(KEY)], "en", 500);
    const prompts = generateContentMock.mock.calls.map(
      ([arg]) => (arg as { prompt: string }).prompt,
    );
    expect(prompts.some((p) => ANALYSIS_PROMPT.test(p))).toBe(false);
    expect(prompts).toHaveLength(2); // one rewrite batch, one impact batch
  });

  it("returns an empty map for no issues, with no model call", async () => {
    const overrides = await generateIssueOverrides("example.nl", [], "en", 500);
    expect(overrides).toEqual({});
    expect(generateContentMock).not.toHaveBeenCalled();
  });
});
