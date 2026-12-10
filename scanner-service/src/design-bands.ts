// Where the design pass looks below the first screen (spec 2026-12-09, S1).
// No package imports, so the root Vitest suite can test it
// (lib/scanner-design-bands.test.ts), the same way as design-findings.ts.
import type { ImageInput } from "./llm-content";

/** The laptop view every scan uses. Image 1 is exactly this, before any scrolling. */
export const FIRST_SCREEN_WIDTH = 1280;
export const FIRST_SCREEN_HEIGHT = 720;
/** The viewport never shows the page below this line, so an endless feed cannot keep growing. */
export const DESIGN_SCROLL_MAX_PX = 2720;
export const DESIGN_SCROLL_STEP_PX = 500;
/** Wait after each scroll step, so images and blocks that load on scroll can appear. */
export const DESIGN_SCROLL_WAIT_MS = 250;
/** Extra wait at the deepest point, before scrolling back to the top. */
export const DESIGN_SETTLE_WAIT_MS = 800;
/**
 * The whole band capture (scroll, re-dismiss, clips) gets this long. The quick
 * scan waits for it before answering, so a slow page must cost the bands, not
 * the scan. Fixed number: 5 stops x 250 ms + 800 + 250 = 2.3 s of planned waits.
 */
export const DESIGN_BAND_BUDGET_MS = 8_000;
/** Per band screenshot; Playwright's default (30 s) is far longer than the budget. */
export const DESIGN_BAND_SHOT_TIMEOUT_MS = 10_000;
/** A band shorter than this shows too little to judge, so it is left out. */
export const DESIGN_BAND_MIN_PX = 300;
/** The model shrinks any image whose long edge is longer than this. */
export const DESIGN_IMAGE_MAX_EDGE_PX = 1568;
/** Image 2 and image 3, in page pixels: top included, bottom excluded. */
export const DESIGN_BANDS = [
  { top: 720, bottom: 1720 },
  { top: 1720, bottom: 2720 },
] as const;

export interface BandClip {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * The scroll positions to visit, in order. Computed once from the height the
 * page has before scrolling, so a page that grows while scrolled (an endless
 * feed) is never followed down. The deepest position keeps the viewport's
 * bottom edge at or above DESIGN_SCROLL_MAX_PX.
 */
export function designScrollStops(pageHeight: number): number[] {
  if (!Number.isFinite(pageHeight)) return [];
  const maxTop = Math.min(DESIGN_SCROLL_MAX_PX, Math.floor(pageHeight)) - FIRST_SCREEN_HEIGHT;
  if (maxTop <= 0) return [];
  const stops: number[] = [];
  for (let top = DESIGN_SCROLL_STEP_PX; top < maxTop; top += DESIGN_SCROLL_STEP_PX) stops.push(top);
  stops.push(maxTop);
  return stops;
}

/** The band clips for a page of this height: cut at the page end, none under 300 px. */
export function designBandClips(pageHeight: number): BandClip[] {
  if (!Number.isFinite(pageHeight)) return [];
  const clips: BandClip[] = [];
  for (const band of DESIGN_BANDS) {
    const height = Math.min(band.bottom, Math.floor(pageHeight)) - band.top;
    if (height < DESIGN_BAND_MIN_PX) continue;
    clips.push({ x: 0, y: band.top, width: FIRST_SCREEN_WIDTH, height });
  }
  return clips;
}

/**
 * Race `work` against a fixed budget. On timeout, return `fallback` and call
 * `onTimeout` once; the timer is cleared when the work wins, so nothing fires
 * later. The work itself is not cancelled: a band screenshot still running is
 * bounded by DESIGN_BAND_SHOT_TIMEOUT_MS and its result is dropped.
 */
export async function withinBudget<T>(
  work: Promise<T>,
  budgetMs: number,
  fallback: T,
  onTimeout: () => void
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<T>((resolve) => {
    timer = setTimeout(() => {
      onTimeout();
      resolve(fallback);
    }, budgetMs);
  });
  try {
    return await Promise.race([work, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * True when both URLs point at the same document: origin, path and query match.
 * The hash is ignored, because a one-page site's scrollspy rewrites it on scroll
 * without leaving the page. An unparsable URL counts as a different document.
 */
export function sameDocumentUrl(a: string, b: string): boolean {
  try {
    const left = new URL(a);
    const right = new URL(b);
    return left.origin === right.origin && left.pathname === right.pathname && left.search === right.search;
  } catch {
    return false;
  }
}

/** What the model receives: image 1 as given, then at most two bands. */
export function designImages(firstScreen: ImageInput, bands: readonly Buffer[]): ImageInput[] {
  return [
    firstScreen,
    ...bands
      .slice(0, DESIGN_BANDS.length)
      .map((band) => ({ base64: band.toString("base64"), mediaType: "image/jpeg" })),
  ];
}
