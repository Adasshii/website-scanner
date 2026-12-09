/**
 * buildDesignAnalysisPrompt() — CMP-17 no-profiling control (D-13), plus the
 * ten-key findings contract (quick task 261208-mc7). Lives in the root Vitest
 * tree, not beside scanner-service/src/design-prompt.ts: root Vitest picks up
 * this file, scanner-service's own `tsc` build does not (its tsconfig only
 * includes src/**\/*), so the service ships no test-only dependency (same
 * placement rationale as lib/scanner-capacity.test.ts).
 */
import { describe, expect, it } from "vitest";
import { buildDesignAnalysisPrompt } from "../scanner-service/src/design-prompt";
import { DESIGN_FINDING_KEYS } from "../scanner-service/src/design-findings";

// Retired names, assembled at runtime so no tracked source file contains the
// literal strings (the plan's repo-wide grep gates treat any match as a regression).
const RETIRED_COOKIE_KEY = ["cookie", "blocks", "page"].join("-");
const RETIRED_POSITIONAL_PREFIX = ["design", "ai", ""].join("-");

describe("buildDesignAnalysisPrompt", () => {
  it("contains the domain it was given", () => {
    expect(buildDesignAnalysisPrompt("example.nl", "en")).toContain("example.nl");
  });

  it("forbids describing, naming, or identifying any person visible in the screenshot", () => {
    const prompt = buildDesignAnalysisPrompt("example.nl", "en");
    expect(prompt).toMatch(/do not describe|not describe|forbid/i);
    expect(prompt).toContain("Do not describe, name or identify any person in the screenshot");
    expect(prompt.toLowerCase()).toContain("person");
  });

  it("still contains all five scoring dimensions and the JSON-only response instruction", () => {
    const prompt = buildDesignAnalysisPrompt("example.nl", "en");
    expect(prompt).toContain("visualHierarchy");
    expect(prompt).toContain("whitespace");
    expect(prompt).toContain("typography");
    expect(prompt).toContain("ctaProminence");
    expect(prompt).toContain("professionalism");
    expect(prompt).toMatch(/JSON only/i);
  });

  it("places the no-profiling instruction before the JSON response shape", () => {
    const prompt = buildDesignAnalysisPrompt("example.nl", "en");
    const noProfilingIndex = prompt.indexOf("Do not describe, name or identify any person");
    const jsonShapeIndex = prompt.indexOf("Respond with JSON only");
    const findingsListIndex = prompt.indexOf("FINDINGS (check each one)");

    expect(noProfilingIndex).toBeGreaterThan(-1);
    expect(jsonShapeIndex).toBeGreaterThan(-1);
    expect(findingsListIndex).toBeGreaterThan(-1);
    expect(jsonShapeIndex).toBeGreaterThan(noProfilingIndex);
    // The rules (including no-profiling) come before the findings list.
    expect(findingsListIndex).toBeGreaterThan(noProfilingIndex);
  });

  it("names every finding key from the single source list", () => {
    const prompt = buildDesignAnalysisPrompt("example.nl", "en");
    for (const key of DESIGN_FINDING_KEYS) {
      expect(prompt).toContain(key);
    }
  });

  it("lists the keys in the same order as DESIGN_FINDING_KEYS", () => {
    const prompt = buildDesignAnalysisPrompt("example.nl", "en");
    const start = prompt.indexOf("FINDINGS (check each one)");
    const positions = DESIGN_FINDING_KEYS.map((key) => prompt.indexOf(`- ${key}:`, start));
    for (const position of positions) expect(position).toBeGreaterThan(-1);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
  });

  it("names no design- key outside DESIGN_FINDING_KEYS", () => {
    const prompt = buildDesignAnalysisPrompt("example.nl", "en");
    const known = new Set<string>(DESIGN_FINDING_KEYS);
    const tokens = prompt.match(/design-[a-z][a-z-]*[a-z]/g) ?? [];
    expect(tokens.length).toBeGreaterThan(0);
    for (const token of tokens) expect(known.has(token)).toBe(true);
  });

  it("uses the renamed cookie key and never the retired names", () => {
    const prompt = buildDesignAnalysisPrompt("example.nl", "en");
    expect(prompt).toContain("design-cookie-banner-blocking");
    expect(prompt).not.toContain(RETIRED_COOKIE_KEY);
    expect(prompt).not.toContain(RETIRED_POSITIONAL_PREFIX);
  });

  it("asks for a findings array with key, found, severity, title and evidence, and no issues array", () => {
    const prompt = buildDesignAnalysisPrompt("example.nl", "en");
    expect(prompt).toContain('"findings"');
    expect(prompt).toContain('"key"');
    expect(prompt).toContain('"found"');
    expect(prompt).toContain('"severity"');
    expect(prompt).toContain('"title"');
    expect(prompt).toContain('"evidence"');
    expect(prompt).not.toContain('"issues"');
  });

  it("instructs Dutch title and evidence for nl and English for en, with the same key list", () => {
    const nl = buildDesignAnalysisPrompt("example.nl", "nl");
    const en = buildDesignAnalysisPrompt("example.nl", "en");
    expect(nl).toContain('Write "title" and "evidence" in Dutch.');
    expect(en).toContain('Write "title" and "evidence" in English.');
    expect(nl).not.toContain('Write "title" and "evidence" in English.');
    expect(en).not.toContain('Write "title" and "evidence" in Dutch.');
    for (const key of DESIGN_FINDING_KEYS) {
      expect(nl).toContain(key);
      expect(en).toContain(key);
    }
  });

  it("falls back to English for an unknown locale instead of interpolating it", () => {
    const prompt = buildDesignAnalysisPrompt("example.nl", "de");
    expect(prompt).toContain('Write "title" and "evidence" in English.');
    expect(prompt).not.toContain("in de.");
  });
});
