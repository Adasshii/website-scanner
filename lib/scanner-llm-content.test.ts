/**
 * llm-content.ts: the user message the scanner sends with the design pass.
 * Package-free, so the root suite tests it without loading the Anthropic SDK
 * (same placement rationale as lib/scanner-design-prompt.test.ts).
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { buildUserContent, normaliseMediaType } from "../scanner-service/src/llm-content";

describe("buildUserContent", () => {
  it("sends the prompt alone when there is no image", () => {
    expect(buildUserContent("Hello")).toEqual([{ type: "text", text: "Hello" }]);
    expect(buildUserContent("Hello", [])).toEqual([{ type: "text", text: "Hello" }]);
  });

  it("puts one image before the prompt, with no label", () => {
    expect(buildUserContent("Look", [{ base64: "AAA", mediaType: "image/jpeg" }])).toEqual([
      { type: "image", source: { type: "base64", media_type: "image/jpeg", data: "AAA" } },
      { type: "text", text: "Look" },
    ]);
  });

  it("labels several images in order and keeps the prompt last", () => {
    const content = buildUserContent("Judge", [
      { base64: "ONE", mediaType: "image/jpeg" },
      { base64: "TWO", mediaType: "image/jpeg" },
      { base64: "THREE", mediaType: "image/png" },
    ]);
    expect(content).toEqual([
      { type: "text", text: "Image 1:" },
      { type: "image", source: { type: "base64", media_type: "image/jpeg", data: "ONE" } },
      { type: "text", text: "Image 2:" },
      { type: "image", source: { type: "base64", media_type: "image/jpeg", data: "TWO" } },
      { type: "text", text: "Image 3:" },
      { type: "image", source: { type: "base64", media_type: "image/png", data: "THREE" } },
      { type: "text", text: "Judge" },
    ]);
  });
});

describe("normaliseMediaType", () => {
  it("keeps the four allowed types, lower-cased and without parameters", () => {
    expect(normaliseMediaType("image/png")).toBe("image/png");
    expect(normaliseMediaType("IMAGE/WEBP; charset=binary")).toBe("image/webp");
    expect(normaliseMediaType("image/gif")).toBe("image/gif");
  });

  it("falls back to jpeg for anything else", () => {
    expect(normaliseMediaType("application/octet-stream")).toBe("image/jpeg");
    expect(normaliseMediaType("")).toBe("image/jpeg");
  });
});

describe("llm.ts wiring", () => {
  const LLM = readFileSync(path.join(process.cwd(), "scanner-service/src/llm.ts"), "utf-8");

  it("builds its content with buildUserContent and has no single-image option left", () => {
    expect(LLM).toContain("buildUserContent(options.prompt, options.images ?? [])");
    expect(LLM).not.toContain("options.image)");
    expect(LLM).not.toContain("image?: {");
  });
});
