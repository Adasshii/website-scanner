import type { Browser } from "playwright";
import type { Issue, PhoneVitals } from "../../types/scanner";
import { getIssueDifficulty } from "./issue-difficulty";

/**
 * Lightweight mobile usability pass.
 *
 * Loads the page once more at a phone viewport and checks the handful of things
 * that most often break the mobile experience for a business owner's customers:
 *   - content wider than the screen (forces horizontal scrolling / zooming out)
 *   - tap targets too small to hit reliably with a thumb
 *   - body text too small to read without pinch-zooming
 *
 * This is deliberately NOT a full second scan: no axe, no Lighthouse, no
 * screenshots. It adds a few seconds, not a doubling of scan cost. With
 * measureSpeed it also times the load over 4G, which can take up to about 12
 * seconds more. Any failure returns an empty list so the mobile pass can never break the main scan.
 *
 * Findings are emitted as `design` issues, so they fold into the UX & Conversion
 * score rather than spawning a separate mobile score.
 */
export interface MobilePass {
  issues: Issue[];
  /** Only with measureSpeed, and only when the page painted. */
  phoneVitals?: PhoneVitals;
}

/** Chrome DevTools' "Fast 4G" preset, so a phone claim is not made from a data-centre connection. */
const FAST_4G = { offline: false, latency: 165, downloadThroughput: 1_012_500, uploadThroughput: 168_750 };
const LOAD_WAIT_MS = 10_000;

export async function checkMobileUsability(
  browser: Browser,
  url: string,
  options: { timeoutMs?: number; measureSpeed?: boolean } = {}
): Promise<MobilePass> {
  const { timeoutMs = 20_000, measureSpeed = false } = options;
  let context = null;
  try {
    context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 3,
      isMobile: true,
      hasTouch: true,
      userAgent:
        "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1 AdashiScanner/1.0",
      ignoreHTTPSErrors: true,
    });
    const page = await context.newPage();
    if (measureSpeed) {
      const cdp = await context.newCDPSession(page);
      await cdp.send("Network.enable");
      await cdp.send("Network.emulateNetworkConditions", FAST_4G);
      await page.addInitScript(recordVitals);
    }
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: timeoutMs });
    // A page that never finishes loading is still measured on what it painted so far.
    if (measureSpeed) await page.waitForLoadState("load", { timeout: LOAD_WAIT_MS }).catch(() => {});
    // Let layout and any responsive JS settle.
    await page.waitForTimeout(1500);

    // Read before the sideways-scroll test: a scroll ends the browser's LCP record.
    const phoneVitals = measureSpeed ? await page.evaluate(readVitals) : undefined;

    const findings = await page.evaluate(() => {
      const result = {
        overflowPx: 0,
        smallTapTargets: 0,
        baseFontPx: 16,
      };

      // 1. Horizontal overflow: how far a visitor can really move the page
      // sideways. scrollWidth alone also counts off-screen menus and sliders
      // that the site hides. The viewport takes its overflow from <html>, or
      // from <body> when <html> is "visible"; when that is hidden or clip a
      // script can still scroll the page but a finger cannot.
      const htmlOverflow = window.getComputedStyle(document.documentElement).overflowX;
      const viewportOverflow =
        htmlOverflow === "visible" && document.body
          ? window.getComputedStyle(document.body).overflowX
          : htmlOverflow;
      if (viewportOverflow !== "hidden" && viewportOverflow !== "clip") {
        window.scrollTo({ left: 100_000, top: 0, behavior: "instant" });
        result.overflowPx = window.scrollX;
        window.scrollTo({ left: 0, top: 0, behavior: "instant" });
      }

      // 2. Tap targets: count clearly-too-small interactive controls.
      // Restrict to button-like controls (not inline text links) to keep this
      // conservative and avoid flagging ordinary in-paragraph links.
      const controls = Array.from(
        document.querySelectorAll(
          'button, [role="button"], input[type="submit"], input[type="button"], a[class*="btn" i], a[class*="button" i]'
        )
      );
      result.smallTapTargets = controls.filter((el) => {
        const rect = el.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) return false; // hidden
        // Apple/Google guidance is ~44px. Flag clearly-small targets.
        return rect.width < 40 || rect.height < 40;
      }).length;

      // 3. Base font size: body computed font size.
      if (document.body) {
        const fs = parseFloat(window.getComputedStyle(document.body).fontSize);
        if (!Number.isNaN(fs) && fs > 0) result.baseFontPx = fs;
      }

      return result;
    });

    const issues: Issue[] = [];

    if (findings.overflowPx > 8) {
      issues.push({
        id: "design-mobile-overflow",
        category: "design",
        severity: "major",
        title: "Content is wider than the phone screen",
        description: `On a phone, the page is about ${Math.round(findings.overflowPx)}px wider than the screen, so visitors have to scroll sideways or pinch to see it all.`,
        recommendation: "Make the layout responsive so content fits the screen width. Usually an oversized image, table, or fixed-width element is the cause.",
        impact: 8,
      });
    }

    if (findings.smallTapTargets >= 3) {
      issues.push({
        id: "design-mobile-tap-targets",
        category: "design",
        severity: "minor",
        title: "Buttons are too small to tap easily",
        description: `${findings.smallTapTargets} buttons or links are under 40px on a phone, which makes them fiddly to tap accurately.`,
        recommendation: "Give buttons and key links a minimum tap size of around 44x44px with a bit of spacing between them.",
        impact: 5,
      });
    }

    if (findings.baseFontPx < 13) {
      issues.push({
        id: "design-mobile-small-text",
        category: "design",
        severity: "minor",
        title: "Body text is too small on mobile",
        description: `The main text renders at about ${Math.round(findings.baseFontPx)}px on a phone, below the ~16px most people can read comfortably without zooming.`,
        recommendation: "Set a base font size of at least 16px on mobile so visitors can read without pinch-zooming.",
        impact: 4,
      });
    }

    for (const issue of issues) {
      if (!issue.difficulty) issue.difficulty = getIssueDifficulty(issue.id);
    }

    return { issues, phoneVitals: phoneVitals ?? undefined };
  } catch (err) {
    console.warn(
      `  [mobile] Mobile usability pass skipped: ${err instanceof Error ? err.message : err}`
    );
    return { issues: [] };
  } finally {
    if (context) await context.close().catch(() => {});
  }
}

type VitalsRecord = { lcp: number; fcp: number; tbt: number };
type VitalsWindow = Window & { __adashiVitals?: VitalsRecord };

/** Runs in the page before its own scripts. No named inner functions: tsx wraps those in a helper the page lacks. */
function recordVitals(): void {
  const seen: VitalsRecord = { lcp: 0, fcp: 0, tbt: 0 };
  (window as VitalsWindow).__adashiVitals = seen;
  for (const type of ["largest-contentful-paint", "paint", "longtask"]) {
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) {
        if (type === "largest-contentful-paint") seen.lcp = e.startTime;
        else if (type === "longtask") seen.tbt += seen.fcp > 0 && e.startTime >= seen.fcp ? e.duration - 50 : 0;
        else if (e.name === "first-contentful-paint") seen.fcp = e.startTime;
      }
    }).observe({ type, buffered: true });
  }
}

/** Runs in the page. null when nothing was painted, so there is nothing to claim. */
function readVitals(): VitalsRecord | null {
  const seen = (window as VitalsWindow).__adashiVitals;
  if (!seen || seen.lcp === 0) return null;
  return { lcp: Math.round(seen.lcp), fcp: Math.round(seen.fcp), tbt: Math.round(seen.tbt) };
}
