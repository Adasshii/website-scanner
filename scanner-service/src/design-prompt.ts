// Pure design-analysis prompt builder with zero PACKAGE imports. Its only
// import is the sibling ./design-findings module, which is itself
// dependency-free, so this file can be unit-tested from the root Vitest suite
// (lib/scanner-design-prompt.test.ts) without pulling scanner-service's
// Anthropic SDK dependency graph into the test run (same rationale as capacity.ts).
//
// The ten finding keys have one owner: DESIGN_FINDING_KEYS in ./design-findings.
// The prose below stays a template literal, and a test asserts that it names
// every key in that list and no other design- key.
//
// Pass 2 (spec 2026-12-09, S1): the model may also see two bands below the
// first screen. Five keys stay judged on the first screen only; five are judged
// on every image. The five scores stay on the first screen, so the design score
// keeps its meaning. When no band was captured, the prompt just describes one
// image.
//
// CMP-17 / D-13: this prompt is shared by the public scanner and by bulk
// prospect scans (D-11 keeps a single scan path), so the no-profiling
// instruction below (rule 5) also affects public-scanner output. That is
// intentional and desirable: there is no reason the public scanner should
// profile incidental faces (staff photos, headshots, named bios) either.
import { DESIGN_FINDING_KEYS, toDesignLanguage } from "./design-findings";

const LANGUAGE_LABELS = { en: "English", nl: "Dutch" } as const;

// Referenced so the prompt's key list has a single owner. The template below
// spells the keys out in the approved order; the drift test compares the two.
const KEY_COUNT = DESIGN_FINDING_KEYS.length;

/** Judged on image 1 only: what a visitor understands and can do before scrolling. */
export const FIRST_SCREEN_ONLY_KEYS = [
  "design-unclear-offer",
  "design-unclear-audience",
  "design-no-next-step",
  "design-cluttered",
  "design-cookie-banner-blocking",
] as const;

/** Judged on every image: how the page looks, wherever the problem sits. */
export const ALL_IMAGE_KEYS = [
  "design-stock-photos",
  "design-poor-images",
  "design-dated-look",
  "design-hard-to-read",
  "design-inconsistent-style",
] as const;

function listKeys(keys: readonly string[]): string {
  return `${keys.slice(0, -1).join(", ")} and ${keys[keys.length - 1]}`;
}

function describeView(domain: string, imageCount: number): string {
  if (imageCount === 1) {
    return `You see one screenshot (image 1): the first screen of the homepage of ${domain}, on a laptop (1280 x 720 pixels), before any scrolling. You see nothing below it and no other page.`;
  }
  const count = imageCount === 2 ? "two" : "three";
  const third = imageCount === 3 ? " Image 3 is the part below that, from 1,720 to 2,720 pixels down." : "";
  return `You see ${count} screenshots of the homepage of ${domain}, on a laptop (1280 pixels wide). Image 1 is the first screen (1280 x 720 pixels), before any scrolling. Image 2 is the part of the page just below it, from 720 to 1,720 pixels down.${third} A part ends where the page ends. You see nothing else of the page and no other page.`;
}

export function buildDesignAnalysisPrompt(domain: string, locale: string, imageCount: number = 1): string {
  const languageCode = toDesignLanguage(locale);
  const language = LANGUAGE_LABELS[languageCode];
  const images = Number.isFinite(imageCount) ? Math.max(1, Math.min(3, Math.floor(imageCount))) : 1;
  const withBands = images > 1;
  const evidenceNlRule =
    languageCode === "nl"
      ? `Also write "evidenceNl": the same text as "evidence".`
      : `Also write "evidenceNl": the same evidence, written in Dutch.`;

  // Rules about images 2 and 3 only appear when the model gets them; with the
  // first screen alone they would describe images it never sees.
  const rules = [
    "Judge only what you can see in the screenshots. Never say the site as a whole lacks something; you only see the top of its homepage.",
    "Mark a finding as found only when it is clearly visible. When you are not sure, mark it as not found. A wrong finding costs more trust than a missed one.",
    "Every found finding needs evidence: name the concrete thing you see, for example the actual heading text, the colour of the button, or what the photo shows. No general statements.",
    "Write for a business owner who is not technical. Do not use the words hero, CTA, above the fold, UX, UI, contrast ratio, font weight, viewport or whitespace. Say what a visitor sees and what it means for them.",
    "Do not describe, name or identify any person in the screenshots (staff photos, headshots, named bios). You may say that a photo shows people, not who they are or what they look like.",
    `A cookie banner or pop-up that covers the page counts only for "design-cookie-banner-blocking". Judge the other findings on what is still visible.`,
    `Write "title" and "evidence" in ${language}. ${evidenceNlRule} Keys stay in English.`,
    ...(withBands
      ? [
          `Judge ${listKeys(FIRST_SCREEN_ONLY_KEYS)} on image 1 only. Never use image 2 or 3 for these five.`,
          `Judge ${listKeys(ALL_IMAGE_KEYS)} on every image. A finding counts as found when it shows on any image; the evidence names the clearest place it shows. Write that location inside "evidence" and "evidenceNl", in that field's language: in English "at the top of the page" or "further down the page", in Dutch "bovenaan" or "verderop op de pagina". Never write "image 1", "image 2" or "image 3" in a title, evidence or evidenceNl.`,
        ]
      : []),
    "An empty grey box or a blank area is never evidence of any finding. It can be an image that did not load.",
    ...(withBands
      ? [
          "A sticky header, a cookie bar or a pop-up that shows up again in image 2 or 3 is not a finding. It is the same bar repeated, or an overlay that opened while the page was scrolled.",
        ]
      : []),
  ];
  const numberedRules = rules.map((rule, index) => `${index + 1}. ${rule}`).join("\n");

  return `You are a senior web designer. A business owner asked you one question: "What does a new customer notice in the first seconds on my homepage?"

${describeView(domain, images)}

RULES
${numberedRules}

FINDINGS (check each one)
- design-unclear-offer: After 5 seconds, a visitor cannot tell what the business does. There is no heading or text on the first screen that names the service or product.
- design-unclear-audience: The first screen does not show who the business is for (which customers, which area). Only mark this when the offer itself is clear.
- design-no-next-step: The first screen has no visible button or link that asks the visitor to do something (call, request a quote, book, contact). A menu item alone does not count.
- design-stock-photos: A large photo is clearly a generic stock photo that says nothing about this business (posed models, generic handshake, laptop on a desk), and no image shows a photo of the business's own work, products or premises.
- design-poor-images: A photo or logo is blurry, stretched, pixelated or cut off badly.
- design-dated-look: The page looks clearly outdated, about 10 years or older in style (for example heavy gradients, bevelled buttons, clip art, a narrow fixed-width page with empty bands at the sides).
- design-cluttered: The first screen has no clear focal point: many competing elements, colours or blocks of text, so the eye does not know where to start.
- design-hard-to-read: Text is hard to read: light text on a light background, text over a busy photo, or very small or thin text.
- design-inconsistent-style: The page mixes clearly different styles: several unrelated fonts, clashing colours or buttons that each look different.
- design-cookie-banner-blocking: A cookie banner or pop-up covers a large part of the first screen.

SCORES (0 = very poor, 100 = excellent), judged on image 1 only:
- visualHierarchy: is there a clear focal point, and does the eye flow naturally?
- whitespace: is the spacing balanced?
- typography: is the text readable, consistent and professional?
- ctaProminence: is the next step visible and inviting?
- professionalism: does the first screen look polished and trustworthy?

Respond with JSON only, in this shape:
{
  "visualHierarchy": <number>,
  "whitespace": <number>,
  "typography": <number>,
  "ctaProminence": <number>,
  "professionalism": <number>,
  "findings": [
    {
      "key": "<one key from the list>",
      "found": <true or false>,
      "severity": "<major or minor; only when found>",
      "title": "<when found: one short line, what a visitor notices>",
      "evidence": "<when found: one or two sentences naming what you see and what it means for a visitor>",
      "evidenceNl": "<when found: the evidence in Dutch>"
    }
  ]
}
List all ${KEY_COUNT} keys, each once, in the order above. Use "major" only when the finding clearly costs customers (for example a visitor cannot tell what the business does). Otherwise use "minor".`;
}
