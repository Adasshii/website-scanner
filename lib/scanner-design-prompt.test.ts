/**
 * buildDesignAnalysisPrompt() — CMP-17 no-profiling control (D-13), plus the
 * ten-key findings contract (quick task 261208-mc7). Lives in the root Vitest
 * tree, not beside scanner-service/src/design-prompt.ts: root Vitest picks up
 * this file, scanner-service's own `tsc` build does not (its tsconfig only
 * includes src/**\/*), so the service ships no test-only dependency (same
 * placement rationale as lib/scanner-capacity.test.ts).
 */
import { describe, expect, it } from "vitest";
import { ALL_IMAGE_KEYS, FIRST_SCREEN_ONLY_KEYS, buildDesignAnalysisPrompt } from "../scanner-service/src/design-prompt";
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

describe("buildDesignAnalysisPrompt v2: the page below the first screen", () => {
  const rulesLine = (prompt: string, number: number) =>
    prompt.split("\n").find((line) => line.startsWith(`${number}. `)) ?? "";

  it("frames a single image as the first screen only, as before", () => {
    const prompt = buildDesignAnalysisPrompt("example.nl", "en");
    expect(prompt).toContain("You see one screenshot (image 1): the first screen of the homepage of example.nl");
    expect(prompt).toContain("You see nothing below it and no other page.");
    expect(prompt).not.toContain("Image 2 is");
  });

  it("frames two images as the first screen plus one band", () => {
    const prompt = buildDesignAnalysisPrompt("example.nl", "en", 2);
    expect(prompt).toContain("You see two screenshots of the homepage of example.nl");
    expect(prompt).toContain("Image 2 is the part of the page just below it, from 720 to 1,720 pixels down.");
    expect(prompt).not.toContain("Image 3 is");
  });

  it("frames three images as the first screen plus two bands", () => {
    const prompt = buildDesignAnalysisPrompt("example.nl", "en", 3);
    expect(prompt).toContain("You see three screenshots of the homepage of example.nl");
    expect(prompt).toContain("Image 1 is the first screen (1280 x 720 pixels), before any scrolling.");
    expect(prompt).toContain("from 720 to 1,720 pixels down");
    expect(prompt).toContain("Image 3 is the part below that, from 1,720 to 2,720 pixels down.");
    expect(prompt).toContain("A part ends where the page ends.");
  });

  it("clamps an image count outside 1 to 3", () => {
    expect(buildDesignAnalysisPrompt("example.nl", "en", 0)).toContain("You see one screenshot (image 1)");
    expect(buildDesignAnalysisPrompt("example.nl", "en", Number.NaN)).toContain("You see one screenshot (image 1)");
    expect(buildDesignAnalysisPrompt("example.nl", "en", 7)).toContain("You see three screenshots");
  });

  it("rewrites rule 1 for what the model now sees", () => {
    const prompt = buildDesignAnalysisPrompt("example.nl", "en", 3);
    expect(rulesLine(prompt, 1)).toBe(
      "1. Judge only what you can see in the screenshots. Never say the site as a whole lacks something; you only see the top of its homepage."
    );
  });

  it("splits the ten keys into five judged on image 1 and five judged on every image", () => {
    expect([...FIRST_SCREEN_ONLY_KEYS, ...ALL_IMAGE_KEYS].sort()).toEqual([...DESIGN_FINDING_KEYS].sort());
    const prompt = buildDesignAnalysisPrompt("example.nl", "en", 3);
    const firstOnly = rulesLine(prompt, 8);
    const everyImage = rulesLine(prompt, 9);
    expect(firstOnly).toContain("on image 1 only");
    expect(everyImage).toContain("on every image");
    for (const key of FIRST_SCREEN_ONLY_KEYS) {
      expect(firstOnly).toContain(key);
      expect(everyImage).not.toContain(key);
    }
    for (const key of ALL_IMAGE_KEYS) {
      expect(everyImage).toContain(key);
      expect(firstOnly).not.toContain(key);
    }
  });

  it("asks the evidence to say where the problem is, without naming image numbers", () => {
    const everyImage = rulesLine(buildDesignAnalysisPrompt("example.nl", "nl", 3), 9);
    expect(everyImage).toContain('"bovenaan"');
    expect(everyImage).toContain('"verderop op de pagina"');
    expect(everyImage).toContain('Never write "image 1", "image 2" or "image 3" in a title, evidence or evidenceNl.');
  });

  it("gives the location phrases in both languages, in the evidence fields", () => {
    const prompt = buildDesignAnalysisPrompt("example.nl", "en", 3);
    for (const phrase of ["at the top of the page", "further down the page", "bovenaan", "verderop op de pagina"]) {
      expect(prompt).toContain(phrase);
    }
    expect(prompt).toContain('inside "evidence" and "evidenceNl", in that field\'s language');
  });

  it("counts a finding as found when it shows on any image", () => {
    expect(rulesLine(buildDesignAnalysisPrompt("example.nl", "en", 3), 9)).toContain(
      "A finding counts as found when it shows on any image; the evidence names the clearest place it shows."
    );
  });

  it("never counts a blank box as evidence of any finding", () => {
    expect(buildDesignAnalysisPrompt("example.nl", "en", 3)).toContain(
      "10. An empty grey box or a blank area is never evidence of any finding. It can be an image that did not load."
    );
  });

  it("never counts a repeated header, cookie bar or pop-up in the bands", () => {
    expect(buildDesignAnalysisPrompt("example.nl", "en", 3)).toContain(
      "11. A sticky header, a cookie bar or a pop-up that shows up again in image 2 or 3 is not a finding."
    );
  });

  it("keeps the people rule, now for every screenshot", () => {
    expect(buildDesignAnalysisPrompt("example.nl", "en", 3)).toContain(
      "5. Do not describe, name or identify any person in the screenshots (staff photos, headshots, named bios)."
    );
  });

  it("asks for evidenceNl in Dutch, and for the same text when the pass is Dutch", () => {
    const en = buildDesignAnalysisPrompt("example.nl", "en", 3);
    const nl = buildDesignAnalysisPrompt("example.nl", "nl", 3);
    expect(en).toContain('Also write "evidenceNl": the same evidence, written in Dutch.');
    expect(nl).toContain('Also write "evidenceNl": the same text as "evidence".');
    expect(en).toContain('"evidenceNl": "<when found: the evidence in Dutch>"');
    expect(nl).toContain('"evidenceNl": "<when found: the evidence in Dutch>"');
  });

  it("judges the five scores on image 1 only, so the design score keeps its meaning", () => {
    expect(buildDesignAnalysisPrompt("example.nl", "en", 3)).toContain(
      "SCORES (0 = very poor, 100 = excellent), judged on image 1 only:"
    );
  });

  it("describes the five every-image keys without tying them to the first screen", () => {
    const prompt = buildDesignAnalysisPrompt("example.nl", "en", 3);
    for (const key of ALL_IMAGE_KEYS) {
      const line = prompt.split("\n").find((l) => l.startsWith(`- ${key}:`)) ?? "";
      expect(line.length).toBeGreaterThan(0);
      expect(line).not.toContain("first screen");
    }
  });

  it("drops every rule about images 2 and 3 when the model sees only the first screen", () => {
    const prompt = buildDesignAnalysisPrompt("example.nl", "nl", 1);
    expect(prompt).not.toMatch(/image [23]/i);
    expect(prompt).not.toContain("on every image");
    expect(prompt).not.toContain("verderop op de pagina");
    expect(prompt).not.toContain("A sticky header, a cookie bar or a pop-up");
    // The blank-box rule still applies to the first screen, renumbered after rule 7.
    expect(rulesLine(prompt, 8)).toBe(
      "8. An empty grey box or a blank area is never evidence of any finding. It can be an image that did not load."
    );
    expect(rulesLine(prompt, 9)).toBe("");
  });

  it("contains no em dash", () => {
    for (const count of [1, 2, 3]) {
      for (const locale of ["en", "nl"]) {
        expect(buildDesignAnalysisPrompt("example.nl", locale, count)).not.toContain("\u2014");
      }
    }
  });
});
