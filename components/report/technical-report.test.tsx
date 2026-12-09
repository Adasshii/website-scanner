import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import nl from "@/messages/nl.json";
import { TechnicalReport } from "@/components/report/technical-report";
import type { Issue, PageResult, ScanScores } from "@/types/scanner";

afterEach(cleanup);

const CLEAR_LINE = nl.technicalReport.firstScreenClear;

const scores: ScanScores = {
  overall: 88, accessibility: 94, content: 95, seo: 88, performance: 80, security: 77, design: 95,
};

function page(issues: Issue[]): PageResult {
  return {
    url: "https://example.nl/",
    statusCode: 200,
    loadTimeMs: 1200,
    // The component reads issues and scores only.
    data: {} as PageResult["data"],
    issues,
    scores,
  };
}

const designIssue: Issue = {
  id: "design-form-friction",
  category: "design",
  severity: "minor",
  title: "Formulier heeft te veel velden",
  description: "Zes velden voor een offerte.",
  recommendation: "Vraag minder.",
  impact: 5,
};

function show(pages: PageResult[], firstScreenClear: boolean) {
  render(
    <NextIntlClientProvider locale="nl" messages={nl}>
      <TechnicalReport scores={scores} pages={pages} firstScreenClear={firstScreenClear} />
    </NextIntlClientProvider>
  );
}

describe("TechnicalReport, the clear first screen", () => {
  it("says so beside the design issues that were found", () => {
    show([page([designIssue])], true);
    expect(screen.getByText(CLEAR_LINE)).toBeDefined();
  });

  it("says so even when design has no issues at all, instead of hiding the section", () => {
    show([page([])], true);
    expect(screen.getByText(CLEAR_LINE)).toBeDefined();
  });

  it("stays silent when the check did not run or found something", () => {
    show([page([designIssue])], false);
    expect(screen.queryByText(CLEAR_LINE)).toBeNull();
  });

  it("hides the design section entirely when there is nothing to say", () => {
    // No issues and no clear verdict: the section must not appear with a
    // heading and nothing under it.
    show([page([])], false);
    expect(screen.queryByText(nl.common.category.design)).toBeNull();
  });
});
