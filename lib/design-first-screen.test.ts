import { describe, it, expect } from "vitest";
import { isFirstScreenClear } from "./design-first-screen";

describe("isFirstScreenClear", () => {
  const clear = { overallScore: 88, language: "nl", findings: [] };

  it("is true only when the check ran and found none of the ten", () => {
    expect(isFirstScreenClear(clear)).toBe(true);
    expect(isFirstScreenClear({ ...clear, language: "en" })).toBe(true);
  });

  it("is false when the check found something", () => {
    expect(
      isFirstScreenClear({
        overallScore: 40,
        language: "en",
        findings: [{ key: "design-dated-look", severity: "major", title: "Old", evidence: "Plain." }],
      })
    ).toBe(false);
  });

  it("is false when no design row was stored, so nothing is claimed", () => {
    // The column is null when the model answer was unreadable or the call
    // failed. Silence is right there: we did not check, so we say nothing.
    for (const nothing of [null, undefined, {}, [], "nope", 42]) {
      expect(isFirstScreenClear(nothing)).toBe(false);
    }
  });

  it("is false for a row written before the ten keys existed", () => {
    // A legacy row holds free sentences under `issues` and no `findings`
    // array. It never checked the ten, so it cannot report them clear.
    expect(isFirstScreenClear({ overallScore: 61, issues: ["looks dated"] })).toBe(false);
    expect(isFirstScreenClear({ overallScore: 61, issues: [] })).toBe(false);
  });

  it("is false when the row is damaged", () => {
    expect(isFirstScreenClear({ overallScore: "88", findings: [] })).toBe(false);
    expect(isFirstScreenClear({ overallScore: Number.NaN, findings: [] })).toBe(false);
    expect(isFirstScreenClear({ findings: [] })).toBe(false);
    expect(isFirstScreenClear({ overallScore: 88, findings: null })).toBe(false);
  });
});
