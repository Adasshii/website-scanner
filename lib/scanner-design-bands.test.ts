/**
 * design-bands.ts (spec S1): where the design pass looks below the first
 * screen. The geometry is pure; the real browser behaviour is checked by
 * scanner-service/scripts/verify-design-bands.ts against local fixtures.
 * The source-order tests read scanner.ts and index.ts, the same way
 * lib/own-site-wiring.test.ts does.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  DESIGN_BAND_BUDGET_MS,
  DESIGN_BAND_MIN_PX,
  DESIGN_BAND_SHOT_TIMEOUT_MS,
  DESIGN_IMAGE_MAX_EDGE_PX,
  DESIGN_SCROLL_MAX_PX,
  FIRST_SCREEN_HEIGHT,
  FIRST_SCREEN_WIDTH,
  designBandClips,
  designImages,
  designScrollStops,
  sameDocumentUrl,
  withinBudget,
} from "../scanner-service/src/design-bands";

describe("design band constants", () => {
  it("match the spec", () => {
    expect(FIRST_SCREEN_WIDTH).toBe(1280);
    expect(FIRST_SCREEN_HEIGHT).toBe(720);
    expect(DESIGN_SCROLL_MAX_PX).toBe(2720);
    expect(DESIGN_BAND_MIN_PX).toBe(300);
    expect(DESIGN_IMAGE_MAX_EDGE_PX).toBe(1568);
    expect(DESIGN_BAND_BUDGET_MS).toBe(8_000);
    expect(DESIGN_BAND_SHOT_TIMEOUT_MS).toBe(10_000);
  });
});

describe("withinBudget", () => {
  it("returns the work's result when it finishes in time, without calling onTimeout", async () => {
    let timedOut = false;
    const result = await withinBudget(Promise.resolve(["band"]), 50, [] as string[], () => {
      timedOut = true;
    });
    expect(result).toEqual(["band"]);
    expect(timedOut).toBe(false);
  });

  it("returns the fallback and calls onTimeout once when the work runs past the budget", async () => {
    let timeouts = 0;
    const never = new Promise<string[]>(() => {});
    const started = Date.now();
    const result = await withinBudget(never, 30, [] as string[], () => {
      timeouts += 1;
    });
    expect(result).toEqual([]);
    expect(timeouts).toBe(1);
    expect(Date.now() - started).toBeLessThan(1_000);
  });

  it("does not call onTimeout later for work that finished first", async () => {
    let timeouts = 0;
    await withinBudget(Promise.resolve(1), 20, 0, () => {
      timeouts += 1;
    });
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(timeouts).toBe(0);
  });
});

describe("designScrollStops", () => {
  it("scrolls in 500 px steps and never shows the page below 2,720 px", () => {
    expect(designScrollStops(10_000)).toEqual([500, 1000, 1500, 2000]);
    for (const top of designScrollStops(50_000)) expect(top + FIRST_SCREEN_HEIGHT).toBeLessThanOrEqual(DESIGN_SCROLL_MAX_PX);
  });

  it("stops at the end of a shorter page", () => {
    expect(designScrollStops(1500)).toEqual([500, 780]);
    expect(designScrollStops(1220)).toEqual([500]);
    expect(designScrollStops(1000)).toEqual([280]);
  });

  it("does not scroll a page that fits the first screen, or a height it cannot read", () => {
    expect(designScrollStops(720)).toEqual([]);
    expect(designScrollStops(300)).toEqual([]);
    expect(designScrollStops(0)).toEqual([]);
    expect(designScrollStops(Number.NaN)).toEqual([]);
  });
});

describe("designBandClips", () => {
  const band = (y: number, height: number) => ({ x: 0, y, width: 1280, height });

  it("gives two full bands on a long page", () => {
    expect(designBandClips(10_000)).toEqual([band(720, 1000), band(1720, 1000)]);
  });

  it("cuts a band at the end of the page", () => {
    expect(designBandClips(2100)).toEqual([band(720, 1000), band(1720, 380)]);
    expect(designBandClips(1100)).toEqual([band(720, 380)]);
  });

  it("leaves out a band shorter than 300 px", () => {
    expect(designBandClips(1950)).toEqual([band(720, 1000)]);
    expect(designBandClips(1019)).toEqual([]);
    expect(designBandClips(1020)).toEqual([band(720, 300)]);
    expect(designBandClips(900)).toEqual([]);
  });

  it("gives nothing for a page that fits the first screen, or a height it cannot read", () => {
    expect(designBandClips(720)).toEqual([]);
    expect(designBandClips(0)).toEqual([]);
    expect(designBandClips(Number.NaN)).toEqual([]);
  });

  it("never asks for an image the model would shrink", () => {
    for (const height of [900, 1100, 1950, 2100, 10_000]) {
      for (const clip of designBandClips(height)) {
        expect(Math.max(clip.width, clip.height)).toBeLessThanOrEqual(DESIGN_IMAGE_MAX_EDGE_PX);
        expect(clip.y + clip.height).toBeLessThanOrEqual(DESIGN_SCROLL_MAX_PX);
      }
    }
    expect(Math.max(FIRST_SCREEN_WIDTH, FIRST_SCREEN_HEIGHT)).toBeLessThanOrEqual(DESIGN_IMAGE_MAX_EDGE_PX);
  });
});

describe("sameDocumentUrl", () => {
  it("treats a hash-only change as the same page", () => {
    expect(sameDocumentUrl("https://a.nl/", "https://a.nl/#diensten")).toBe(true);
    expect(sameDocumentUrl("https://a.nl/?x=1#top", "https://a.nl/?x=1#contact")).toBe(true);
    expect(sameDocumentUrl("https://a.nl/", "https://a.nl/")).toBe(true);
  });

  it("treats a path, query or origin change as another page", () => {
    expect(sameDocumentUrl("https://a.nl/", "https://a.nl/privacy")).toBe(false);
    expect(sameDocumentUrl("https://a.nl/", "https://a.nl/?ref=popup")).toBe(false);
    expect(sameDocumentUrl("https://a.nl/", "https://b.nl/")).toBe(false);
    expect(sameDocumentUrl("https://a.nl/", "http://a.nl/")).toBe(false);
  });

  it("treats an unparsable URL as another page", () => {
    expect(sameDocumentUrl("not a url", "not a url")).toBe(false);
    expect(sameDocumentUrl("https://a.nl/", "")).toBe(false);
  });
});

describe("designImages", () => {
  const first = { base64: "Zmlyc3Q=", mediaType: "image/jpeg" };

  it("sends the first screen unchanged, then each band as jpeg", () => {
    const images = designImages(first, [Buffer.from("two"), Buffer.from("three")]);
    expect(images).toEqual([
      first,
      { base64: Buffer.from("two").toString("base64"), mediaType: "image/jpeg" },
      { base64: Buffer.from("three").toString("base64"), mediaType: "image/jpeg" },
    ]);
  });

  it("runs on the first screen alone when there is no band", () => {
    expect(designImages(first, [])).toEqual([first]);
  });

  it("never sends more than three images", () => {
    expect(designImages(first, [Buffer.from("a"), Buffer.from("b"), Buffer.from("c")])).toHaveLength(3);
  });
});

describe("scanner.ts: where the bands are captured", () => {
  const SCANNER = readFileSync(path.join(process.cwd(), "scanner-service/src/scanner.ts"), "utf-8");

  it("captures after the HTML checks and the mobile pass, so the scroll changes no score", () => {
    const issuesFound = SCANNER.indexOf("const issues = analyzeIssues(axeResults, data, loadedUrl)");
    const mobile = SCANNER.indexOf("checkMobileUsability(b, effectiveUrl)");
    // The call is split over several lines, so search for its start only.
    const capture = SCANNER.indexOf("await captureScreens(");
    expect(issuesFound).toBeGreaterThan(-1);
    expect(mobile).toBeGreaterThan(issuesFound);
    expect(capture).toBeGreaterThan(mobile);
  });

  it("takes image 1, then the full page, and only then scrolls, re-dismisses, checks the URL and clips within the budget", () => {
    const start = SCANNER.indexOf("export async function captureScreens(");
    const end = SCANNER.indexOf("export function getBrowser(");
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    const body = SCANNER.slice(start, end);
    const firstDismiss = body.indexOf("await dismissCookieBanner(page)");
    const firstScreen = body.indexOf('fullPage: false, type: "jpeg", quality: 50');
    const fullPage = body.indexOf('fullPage: true, type: "jpeg", quality: 80');
    const scroll = body.indexOf("designScrollStops(");
    const backToTop = body.indexOf('window.scrollTo({ top: 0, behavior: "instant"', scroll);
    const redismiss = body.indexOf("await dismissCookieBanner(page)", backToTop);
    const urlCheck = body.indexOf("!sameDocumentUrl(page.url(), startUrl)", redismiss);
    const clip = body.indexOf("fullPage: true, clip,", urlCheck);
    expect(firstDismiss).toBeGreaterThan(-1);
    expect(firstScreen).toBeGreaterThan(firstDismiss);
    expect(fullPage).toBeGreaterThan(firstScreen);
    expect(scroll).toBeGreaterThan(fullPage);
    expect(backToTop).toBeGreaterThan(scroll);
    expect(redismiss).toBeGreaterThan(backToTop);
    expect(urlCheck).toBeGreaterThan(redismiss);
    expect(clip).toBeGreaterThan(urlCheck);
    expect(body).toContain("timeout: DESIGN_BAND_SHOT_TIMEOUT_MS");
    expect(body).toContain("withinBudget(");
    expect(body).toContain("DESIGN_BAND_BUDGET_MS");
    expect(body).not.toContain("window.scrollTo(0,");
  });
});

describe("index.ts: who asks for bands", () => {
  const INDEX = readFileSync(path.join(process.cwd(), "scanner-service/src/index.ts"), "utf-8");

  it("only scans whose design pass will run ask for bands; the sync full scan does not", () => {
    // The quick route starts the background design pass only with a scanId.
    expect(INDEX).toContain("scanPage({ url, designBands: Boolean(scanId) })");
    expect(INDEX).toContain("designBands: pages.length === 0");
    expect(INDEX).toContain("pages.push(await scanPage({ url: pageUrl }));");
  });

  it("both design call sites pass the bands", () => {
    expect(INDEX).toContain("generateDesignAnalysis(domain, screenshotUrl ?? \"\", designScreenshotBuffer, locale, designBandBuffers)");
    expect(INDEX).toContain("generateDesignAnalysis(domain, firstScreenshotUrl ?? \"\", firstDesignBuffer, locale, firstBandBuffers)");
  });

  it("logs how long the design call took at both call sites, and gives the quick path 90 s", () => {
    expect(INDEX).toContain("const DESIGN_BG_TIMEOUT_MS = 90_000;");
    expect(INDEX).toContain("DESIGN_BG_TIMEOUT_MS,");
    expect(INDEX).not.toContain("60_000,");
    expect(INDEX).toContain("[design-bg] Design call for ${scanId}:");
    expect(INDEX).toContain("[full-scan-async] Design AI analysis: score=");
    expect(INDEX.split("Date.now() - designStartedAt").length - 1).toBe(2);
    expect(INDEX).toContain("[design-bg] No result for ${scanId}, keeping HTML score");
  });
});
