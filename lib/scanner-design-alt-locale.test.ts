/**
 * Quick scan: the alt-language text for the ten design findings.
 *
 * On a quick scan the design pass runs in the background, AFTER the locale AI
 * pipeline has already produced issues_alt. So the design findings were never
 * in the pipeline's input and issues_alt carried no entry for them: an English
 * visitor to a Dutch report read the Dutch heading and the Dutch evidence.
 *
 * design-alt-locale.ts is the seam that closes it. It is dependency-free apart
 * from a relative type import, so it is unit-testable from the root Vitest
 * suite without pulling scanner-service's Anthropic SDK graph into the run
 * (same rationale as design-findings.ts). The model pass and both database
 * halves are injected, so nothing here reaches a network or a database.
 */
import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  addDesignFindingsToIssuesAlt,
  mergeIssuesAlt,
  type IssueOverride,
  type IssuesAltPatch,
} from "../scanner-service/src/design-alt-locale";
import type { Issue } from "../types/scanner";

function designIssue(id: string, title: string): Issue {
  return {
    id,
    category: "design",
    severity: "major",
    title,
    description: `Dutch evidence for ${id}`,
    recommendation: `Dutch approved advice for ${id}`,
    impact: 8,
  };
}

const EN_OVERRIDE: IssueOverride = {
  title: "No clear next step",
  description: "The first screen offers no button.",
  recommendation: "Add one clear button on the first screen.",
  whyItMatters: "A visitor who cannot act leaves.",
};

describe("mergeIssuesAlt", () => {
  it("writes a fresh patch when the row carries no issues_alt yet", () => {
    const patch = mergeIssuesAlt(null, "en", { "design-no-next-step": EN_OVERRIDE });
    expect(patch).toEqual({ locale: "en", byId: { "design-no-next-step": EN_OVERRIDE } });
  });

  it("keeps every existing entry and adds the design findings beside them", () => {
    const stored = { locale: "en", byId: { "missing-h1": { title: "No main heading" } } };
    const patch = mergeIssuesAlt(stored, "en", { "design-cluttered": EN_OVERRIDE });
    expect(patch).toEqual({
      locale: "en",
      byId: {
        "missing-h1": { title: "No main heading" },
        "design-cluttered": EN_OVERRIDE,
      },
    });
  });

  it("never overwrites an id the pipeline already translated", () => {
    // design-cookie-banner-blocking is both a model finding key and an HTML
    // check id. When the HTML card is the one on the page, its translated text
    // stands and there is nothing left to add, so no write happens at all.
    const stored = {
      locale: "en",
      byId: { "design-cookie-banner-blocking": { title: "Cookie notice covers the page" } },
    };
    expect(
      mergeIssuesAlt(stored, "en", { "design-cookie-banner-blocking": EN_OVERRIDE }),
    ).toBeNull();
  });

  it("adds the new ids and leaves an already translated one untouched", () => {
    const stored = { locale: "en", byId: { "design-cluttered": { title: "Too busy" } } };
    const patch = mergeIssuesAlt(stored, "en", {
      "design-cluttered": EN_OVERRIDE,
      "design-no-next-step": EN_OVERRIDE,
    });
    expect(patch).toEqual({
      locale: "en",
      byId: {
        "design-cluttered": { title: "Too busy" },
        "design-no-next-step": EN_OVERRIDE,
      },
    });
  });

  it("refuses to merge into a row written in another language", () => {
    const stored = { locale: "nl", byId: { "missing-h1": { title: "Geen hoofdkop" } } };
    expect(mergeIssuesAlt(stored, "en", { "design-cluttered": EN_OVERRIDE })).toBeNull();
  });

  it("treats a junk row as no row at all", () => {
    expect(mergeIssuesAlt("not an object", "en", { "design-cluttered": EN_OVERRIDE })).toEqual({
      locale: "en",
      byId: { "design-cluttered": EN_OVERRIDE },
    });
    expect(mergeIssuesAlt({ locale: "en" }, "en", { "design-cluttered": EN_OVERRIDE })).toEqual({
      locale: "en",
      byId: { "design-cluttered": EN_OVERRIDE },
    });
  });

  it("writes nothing when there is nothing to add", () => {
    expect(mergeIssuesAlt({ locale: "en", byId: {} }, "en", {})).toBeNull();
  });
});

function deps(stored: unknown, overrides: Record<string, IssueOverride>) {
  const written: IssuesAltPatch[] = [];
  const generateOverrides = vi.fn(async () => overrides);
  return {
    written,
    generateOverrides,
    deps: {
      readIssuesAlt: async () => stored,
      writeIssuesAlt: async (patch: IssuesAltPatch) => {
        written.push(patch);
      },
      generateOverrides,
    },
  };
}

describe("addDesignFindingsToIssuesAlt", () => {
  it("translates only the design findings and merges them into issues_alt", async () => {
    const d = deps({ locale: "en", byId: { "missing-h1": { title: "No main heading" } } }, {
      "design-no-next-step": EN_OVERRIDE,
    });
    const issues = [designIssue("design-no-next-step", "Geen duidelijke volgende stap")];

    const patch = await addDesignFindingsToIssuesAlt(issues, "en", d.deps);

    expect(d.generateOverrides).toHaveBeenCalledWith(issues, "en");
    expect(patch).toEqual({
      locale: "en",
      byId: {
        "missing-h1": { title: "No main heading" },
        "design-no-next-step": EN_OVERRIDE,
      },
    });
    expect(d.written).toEqual([patch]);
  });

  it("calls no model and writes nothing when the scan kept no design finding", async () => {
    const d = deps(null, {});
    const patch = await addDesignFindingsToIssuesAlt([], "en", d.deps);
    expect(patch).toBeNull();
    expect(d.generateOverrides).not.toHaveBeenCalled();
    expect(d.written).toEqual([]);
  });

  it("writes nothing when the model pass came back empty", async () => {
    const d = deps(null, {});
    const patch = await addDesignFindingsToIssuesAlt(
      [designIssue("design-cluttered", "Te vol")],
      "en",
      d.deps,
    );
    expect(patch).toBeNull();
    expect(d.written).toEqual([]);
  });

  it("writes nothing when the stored row is in another language", async () => {
    const d = deps({ locale: "nl", byId: {} }, { "design-cluttered": EN_OVERRIDE });
    const patch = await addDesignFindingsToIssuesAlt(
      [designIssue("design-cluttered", "Te vol")],
      "en",
      d.deps,
    );
    expect(patch).toBeNull();
    expect(d.written).toEqual([]);
  });
});

/**
 * Wiring guard. runDesignAnalysisBackground cannot be run in a unit test: it
 * needs a database and a browser-made screenshot. What a unit test cannot show
 * is the ORDER, and the order is the point of this fix: the design update is
 * written FIRST so design_ai_analyzed_at keeps its present timing, and the
 * alt-language pass follows in a second write. So this reads the source and
 * asserts that order, the way lib/own-site-wiring.test.ts does.
 *
 * Structural, not behavioural: a rewrite that keeps the order but renames a
 * call will need this block updated.
 */
describe("quick scan wiring: the alt pass runs after the design update", () => {
  const source = readFileSync(
    path.join(process.cwd(), "scanner-service/src/index.ts"),
    "utf-8",
  );
  const code = source
    .split("\n")
    .filter((line) => !/^\s*(\/\/|\/\*|\*)/.test(line))
    .join("\n");

  const start = code.indexOf("async function runDesignAnalysisBackground");
  const end = code.indexOf('app.post("/api/scan/quick"');
  const body = code.slice(start, end);

  it("sits inside the background design pass, not in the request path", () => {
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    expect(body).toContain("addDesignFindingsToIssuesAlt(");
    // Exactly one call site, and it is this one.
    expect(code.split("addDesignFindingsToIssuesAlt(").length - 1).toBe(1);
  });

  it("writes the design score and design_ai_analyzed_at before it", () => {
    const designWrite = body.indexOf("design_ai_analysis: designAnalysis");
    const altPass = body.indexOf("addDesignFindingsToIssuesAlt(");
    expect(designWrite).toBeGreaterThan(-1);
    expect(altPass).toBeGreaterThan(designWrite);
  });

  it("translates the kept findings into the other locale", () => {
    expect(body).toMatch(/addDesignFindingsToIssuesAlt\(keptDesignIssues, otherLocale\(locale\)/);
  });
});
