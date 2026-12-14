import "dotenv/config";
import express from "express";
import helmet from "helmet";
import cors from "cors";
import { createClient } from "@supabase/supabase-js";
import { authMiddleware } from "./middleware/auth";
import { scanPage, closeBrowser, withBrowser } from "./scanner";
import type { ScanPageResultWithScreenshot } from "./scanner";
import { discoverPages } from "./discovery";
import {
  runLocaleAiPipeline,
  generateIssueOverrides,
  otherLocale,
  generateSalesBrief,
  generateDesignAnalysis,
  type DesignAnalysis,
} from "./ai";
import {
  dedupeDesignFindingIssues,
  designFindingsToIssues,
  toDesignLanguage,
} from "./design-findings";
import { findCachedDesignAnalysis } from "./design-cache";
import { addDesignFindingsToIssuesAlt } from "./design-alt-locale";
import { uploadScreenshot } from "./screenshots";
import type { ScanRequest, PageResult, ScanScores, ScanSummary, Issue, ScreenshotInfo } from "../../types/scanner";
import type { SupabaseClient } from "@supabase/supabase-js";
import { isAtCapacity, CAPACITY_RETRY_AFTER_SECONDS } from "./capacity";
import { aggregateOwnSite } from "./own-site-facts";
import { storeOwnSiteFacts, validateNicheSlice } from "./own-site-run";
import { saveCompletedScan, markScanFailed } from "./scan-save";
// Deliberately relative, not the shared-lib path alias. Path aliases are
// compile-time only: tsc emits this specifier verbatim into dist/, and Node
// cannot resolve it, which crashed the container on boot and failed
// Railway's healthcheck. Do not "tidy" this back to the alias form -- the
// alias is safe only for import type uses, which tsc erases at emit.
import { computeVerdict } from "../../lib/scoring";

/** Race a promise against a timer; resolve to `fallback` if it times out */
function withTimeout<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const timeout = new Promise<T>((resolve) => {
    timer = setTimeout(() => resolve(fallback), ms);
  });
  return Promise.race([promise.finally(() => clearTimeout(timer)), timeout]);
}

/**
 * Limit for the quick scan's background design call. Was 60 s for one image;
 * three images take longer. Safe at 90 s: the call starts after res.json(), so
 * the app's 180 s request limit (lib/scanner-client.ts line 137) never covers
 * it, and the report page polls for designReady 24 times every 5 s (120 s,
 * components/scan/scan-results.tsx line 83), which still outlasts 90 s.
 */
const DESIGN_BG_TIMEOUT_MS = 90_000;

/**
 * Deadline for the alt-language pass over the design findings, matching the
 * quick scan's own AI_CALL_TIMEOUT. It runs after the design score is already
 * stored, so overrunning it costs the alt text for ten cards and nothing else.
 */
const DESIGN_ALT_LOCALE_TIMEOUT_MS = 30_000;

// Supabase client for async scan DB updates
function getSupabase() {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY");
  return createClient(url, key, { auth: { persistSession: false } });
}

// Track in-flight full scans so SIGTERM/crash can mark them failed
const activeFullScans = new Map<string, SupabaseClient>();

async function failScan(scanId: string, supabase: SupabaseClient, reason: string) {
  await markScanFailed(scanId, reason, {
    write: async (values) => {
      const { error } = await supabase.from("scans").update(values).eq("id", scanId);
      return { error };
    },
  });
}

const app = express();
const PORT = parseInt(process.env.PORT || "3001", 10);

// Middleware
app.use(helmet());
app.use(cors({ origin: process.env.ALLOWED_ORIGINS?.split(",") || "*" }));
app.use(express.json());

// ── Health check (no auth) ─────────────────────────────────────────

app.get("/health", (_req, res) => {
  res.json({ status: "ok", service: "adashi-scanner", timestamp: new Date().toISOString() });
});

// ── All scan routes require auth ───────────────────────────────────

app.use("/api", authMiddleware);

// ── Background design analysis (async, updates Supabase directly) ──

async function runDesignAnalysisBackground(
  supabase: SupabaseClient,
  scanId: string,
  domain: string,
  screenshotUrl: string | null,
  designScreenshotBuffer: Buffer | null,
  designBandBuffers: Buffer[],
  htmlDesignScore: number,
  currentScores: ScanScores,
  locale: string,
): Promise<void> {
  console.log(`[design-bg] Starting for scan ${scanId}`);
  const language = toDesignLanguage(locale);

  const markDone = async (updates?: Record<string, unknown>) => {
    try {
      await supabase.from("scans").update({
        design_ai_analyzed_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        ...updates,
      }).eq("id", scanId);
    } catch (err) {
      console.error(`[design-bg] DB update failed for ${scanId}:`, err);
    }
  };

  try {
    // 24h cache. Language and pass version are filtered in the query, so a
    // wrong-language or pass-1 row falls through to a fresh generation.
    const cachedAnalysis = await findCachedDesignAnalysis(supabase, domain, language);
    if (cachedAnalysis) {
      console.log(`[design-bg] Cache hit for ${domain}: findings=${cachedAnalysis.findings.length}`);
    }
    const designStartedAt = Date.now();
    const designAnalysis: DesignAnalysis | null =
      cachedAnalysis ??
      (await withTimeout(
        generateDesignAnalysis(domain, screenshotUrl ?? "", designScreenshotBuffer, locale, designBandBuffers),
        DESIGN_BG_TIMEOUT_MS,
        null
      ));
    if (!cachedAnalysis) {
      // With the "No result" line below, this shows whether three images push
      // the call toward the limit.
      console.log(
        `[design-bg] Design call for ${scanId}: ${Date.now() - designStartedAt}ms, bands=${designBandBuffers.length}, ${designAnalysis ? "result" : "no result"}`
      );
    }

    if (!designAnalysis) {
      console.log(`[design-bg] No result for ${scanId}, keeping HTML score`);
      await markDone();
      return;
    }

    const designScore = Math.max(0, Math.min(100, Math.round(htmlDesignScore * 0.4 + designAnalysis.overallScore * 0.6)));
    const overall = Math.round(
      (currentScores.performance ?? 0) * 0.25 +
      (currentScores.seo ?? 0) * 0.25 +
      (currentScores.accessibility ?? 0) * 0.15 +
      (currentScores.content ?? 0) * 0.15 +
      (currentScores.security ?? 0) * 0.10 +
      designScore * 0.10
    );

    const aiDesignIssues: Issue[] = designFindingsToIssues(designAnalysis);

    // Fetch current pages + summary so we can update both consistently
    const { data: currentScan } = await supabase
      .from("scans")
      .select("pages, summary")
      .eq("id", scanId)
      .single();

    const storedPages: PageResult[] = Array.isArray(currentScan?.pages) ? currentScan.pages : [];
    // Computed once, before the page map, so the alt-language pass below
    // translates exactly the findings the report will show and no others.
    const keptDesignIssues: Issue[] = storedPages.length > 0
      ? dedupeDesignFindingIssues(aiDesignIssues, storedPages[0].issues)
      : [];

    const updatedPages = storedPages.length > 0
      ? storedPages.map((page: PageResult, i: number) =>
          i === 0
            ? {
                ...page,
                issues: [...page.issues, ...keptDesignIssues],
                scores: { ...page.scores, design: designScore, overall },
              }
            : page
        )
      : storedPages;

    // Rebuild summary from updated pages, preserving the AI-generated verdict
    const freshSummary = buildSummary(updatedPages);
    const existingVerdict = (currentScan?.summary as ScanSummary | null)?.verdict;
    const updatedSummary: ScanSummary = existingVerdict
      ? { ...freshSummary, verdict: existingVerdict }
      : freshSummary;

    await markDone({
      scores: { ...currentScores, design: designScore, overall },
      pages: updatedPages,
      summary: updatedSummary,
      // DesignAnalysis requires passVersion, so a cache hit written back here
      // keeps its version and never renews itself as an unversioned row.
      design_ai_analysis: designAnalysis,
    });

    console.log(
      `[design-bg] Done for scan ${scanId}: design=${designScore}, overall=${overall}, findings=${aiDesignIssues.length}, kept=${updatedPages[0]?.issues?.filter((iss: Issue) => iss.category === "design").length ?? 0}`
    );

    // The alt-language text for these findings, written in a SECOND update.
    // It has to come after markDone, not inside it: design_ai_analyzed_at is
    // what the report polls for, and folding another model call into the first
    // write would hold the design score and the card back by the length of that
    // call. The quick response itself is untouched either way -- all of this
    // runs after it has been sent.
    await addDesignFindingsToIssuesAlt(keptDesignIssues, otherLocale(locale), {
      readIssuesAlt: async () => {
        const { data } = await supabase.from("scans").select("issues_alt").eq("id", scanId).single();
        return data?.issues_alt ?? null;
      },
      writeIssuesAlt: async (patch) => {
        const { error } = await supabase
          .from("scans")
          .update({ issues_alt: patch, updated_at: new Date().toISOString() })
          .eq("id", scanId);
        if (error) throw new Error(error.message);
      },
      generateOverrides: (issues, altLocale) =>
        generateIssueOverrides(domain, issues, altLocale, DESIGN_ALT_LOCALE_TIMEOUT_MS),
    }).then(
      (patch) =>
        console.log(
          `[design-bg] Alt locale for ${scanId}: ${patch ? `${keptDesignIssues.length} finding(s) in ${patch.locale}` : "nothing written"}`
        ),
      // Never fail the scan over the alt language: the primary report is
      // already complete and stored.
      (err) => console.error(`[design-bg] Alt locale failed for ${scanId}:`, err),
    );
  } catch (err) {
    console.error(`[design-bg] Failed for scan ${scanId}:`, err);
    await markDone();
  }
}

// ── Quick scan: single page ────────────────────────────────────────

app.post("/api/scan/quick", async (req, res) => {
  const { url, scanId, locale = "en" } = req.body as { url: string; scanId?: string; locale?: string };

  if (!url) {
    res.status(400).json({ error: "url is required" });
    return;
  }

  try {
    console.log(`[quick-scan] Starting: ${url}`);
    // Bands only when the background design pass will run, which needs a scanId
    // (see `designAnalysisPending` further down this route).
    const { result, screenshotBuffer, designScreenshotBuffer, designBandBuffers, overlays } = await withBrowser(() => scanPage({ url, designBands: Boolean(scanId) }));
    console.log(`[quick-scan] Done: ${url} — score ${result.scores.overall}`);

    const summary = buildSummary([result]);

    // Upload screenshot if available
    const supabase = getSupabase();
    let screenshots: Record<string, ScreenshotInfo> | null = null;
    if (screenshotBuffer) {
      try {
        const uploaded = await uploadScreenshot(supabase, "quick-" + Date.now(), 0, screenshotBuffer);
        if (uploaded) {
          screenshots = {
            [result.url]: { path: uploaded.path, url: uploaded.url, overlays },
          };
        }
      } catch (err) {
        console.error("[quick-scan] Screenshot upload failed:", err);
      }
    }

    const domain = new URL(url).hostname;
    const screenshotUrl = screenshots?.[result.url]?.url ?? null;

    // Compute HTML-only design score (no AI — that runs async in background)
    const hasScanError = result.issues.some((i) => i.id === "scan-error");
    const htmlDesignIssues = result.issues.filter((iss) => iss.category === "design");
    const htmlDeduction = htmlDesignIssues.reduce((sum, iss) => sum + iss.impact, 0);
    const htmlDesignScore = Math.max(0, Math.min(100, Math.round(100 - htmlDeduction)));
    const designScore = hasScanError ? 0 : htmlDesignScore;

    const overall = Math.round(
      (result.scores.performance ?? 0) * 0.25 +
      (result.scores.seo ?? 0) * 0.25 +
      result.scores.accessibility * 0.15 +
      result.scores.content * 0.15 +
      (result.scores.security ?? 0) * 0.10 +
      designScore * 0.10
    );

    const resultWithDesign = {
      ...result,
      scores: { ...result.scores, design: designScore, overall },
    };

    // Bilingual AI pipeline: run primary + alt locale in parallel so the language
    // toggle on the resulting report works without re-scanning.
    const AI_CALL_TIMEOUT = 30_000;
    const altLocale = otherLocale(locale);
    const [primaryAi, altAi] = await Promise.all([
      runLocaleAiPipeline(domain, resultWithDesign.scores, summary, [resultWithDesign], result.issues, resultWithDesign.loadTimeMs, locale, AI_CALL_TIMEOUT),
      runLocaleAiPipeline(domain, resultWithDesign.scores, summary, [resultWithDesign], result.issues, resultWithDesign.loadTimeMs, altLocale, AI_CALL_TIMEOUT),
    ]);

    // Primary content goes into the existing columns (legacy schema preserved).
    summary.verdict = primaryAi.executiveSummary;
    const issuesWithContext = result.issues.map((issue) => {
      const ov = primaryAi.issueOverrides[issue.id];
      if (!ov) return issue;
      return {
        ...issue,
        ...(ov.title ? { title: ov.title } : {}),
        ...(ov.description ? { description: ov.description } : {}),
        ...(ov.recommendation ? { recommendation: ov.recommendation } : {}),
        ...(ov.whyItMatters ? { whyItMatters: ov.whyItMatters } : {}),
      };
    });
    const enhancedResult = { ...resultWithDesign, issues: issuesWithContext };
    summary.topIssues = issuesWithContext.slice(0, 10);

    const costEstimate = primaryAi.costEstimate;
    const quickWins = primaryAi.quickWins;
    const websitePersonality = primaryAi.websitePersonality;
    const visitorExperience = primaryAi.visitorExperience;

    // Alt-language mirror payloads — persisted by the Next.js side along with the rest.
    const aiContentAlt = {
      locale: altAi.locale,
      executiveSummary: altAi.executiveSummary,
      visitorExperience: altAi.visitorExperience,
      costEstimate: altAi.costEstimate,
      quickWins: altAi.quickWins,
      websitePersonality: altAi.websitePersonality,
    };
    const issuesAlt = {
      locale: altAi.locale,
      byId: altAi.issueOverrides,
    };

    // Design analysis runs asynchronously — scanId required to update DB when done
    const designAnalysisPending = !hasScanError && !!scanId && !!(screenshotUrl || designScreenshotBuffer);

    console.log(`[quick-scan] AI enhanced: ${url} (primary=${locale}, alt=${altLocale})${designAnalysisPending ? " (design pending)" : ""}`);

    res.json({
      pages: [enhancedResult],
      scores: resultWithDesign.scores,
      summary,
      screenshots,
      costEstimate,
      quickWins,
      websitePersonality,
      visitorExperience,
      aiContentAlt,
      issuesAlt,
      designAnalysisPending,
    });

    // Fire background design analysis after responding — Railway keeps the process alive
    if (designAnalysisPending) {
      setImmediate(() => {
        runDesignAnalysisBackground(
          supabase,
          scanId!,
          domain,
          screenshotUrl,
          designScreenshotBuffer,
          designBandBuffers,
          htmlDesignScore,
          resultWithDesign.scores,
          locale,
        ).catch((err) => console.error("[design-bg] Uncaught error:", err));
      });
    }
  } catch (error) {
    console.error(`[quick-scan] Error:`, error);
    res.status(500).json({
      error: "Scan failed",
      message: error instanceof Error ? error.message : "Unknown error",
    });
  }
});

// ── Full scan: discover + scan multiple pages ──────────────────────

app.post("/api/scan/full", async (req, res) => {
  const { url, maxPages = 7 } = req.body as Pick<ScanRequest, "url" | "maxPages">;

  if (!url) {
    res.status(400).json({ error: "url is required" });
    return;
  }

  const pageLimit = Math.min(maxPages ?? 7, 7); // Hard cap at 7

  try {
    console.log(`[full-scan] Discovering pages: ${url} (max ${pageLimit})`);
    // Chrome stays open for the discovery and every page, then closes.
    const scanResults = await withBrowser(async () => {
      const pageUrls = await discoverPages({
        startUrl: url,
        maxPages: pageLimit,
      });
      console.log(`[full-scan] Found ${pageUrls.length} pages`);

      const pages: ScanPageResultWithScreenshot[] = [];
      for (const pageUrl of pageUrls) {
        console.log(`[full-scan] Scanning: ${pageUrl}`);
        pages.push(await scanPage({ url: pageUrl }));
      }
      return pages;
    });

    const results = scanResults.map((s) => s.result);
    const scores = aggregateScores(results);
    const summary = buildSummary(results);

    console.log(`[full-scan] Done: ${url} — overall ${scores.overall}`);

    res.json({ pages: results, scores, summary });
  } catch (error) {
    console.error(`[full-scan] Error:`, error);
    res.status(500).json({
      error: "Scan failed",
      message: error instanceof Error ? error.message : "Unknown error",
    });
  }
});

// ── Async full scan: fire-and-forget, updates DB directly ─────────

app.post("/api/scan/full-async", async (req, res) => {
  const { url, scanId, maxPages = 7, locale = "en", source, userAgent, prospectId, nicheSlice: rawNicheSlice } = req.body as {
    url: string;
    scanId: string;
    maxPages?: number;
    locale?: string;
    source?: "bulk";
    userAgent?: string;
    // Accepted and logged only — the service does not write to the `prospects`
    // table. Status write-back is reconciled on the Next.js side (plan 04-04).
    prospectId?: string;
    // Phase 9 (D-9-12): the niche profile slice the own-site path needs. Typed
    // unknown on purpose: it is untrusted input and is validated below before
    // anything reads it. Absent on every public scan.
    nicheSlice?: unknown;
  };

  if (!url || !scanId) {
    res.status(400).json({ error: "url and scanId are required" });
    return;
  }

  // The slice is an untrusted enhancement, like `source` and `userAgent` below:
  // a malformed one is ignored and logged, never answered with an error status,
  // because refusing a whole scan over it would turn a cosmetic fault into a lost
  // prospect (D-9-12, T-9-18). No slice means no own-site work at all.
  const sliceCheck = validateNicheSlice(rawNicheSlice);
  if (!sliceCheck.ok) {
    console.warn(`[full-scan-async] nicheSlice ignored for scan ${scanId}: ${sliceCheck.reason}`);
  }
  const nicheSlice = sliceCheck.ok ? sliceCheck.slice : null;

  // Capacity guard (D-08, SCAN-02, T-04-04): refuse bulk work above the
  // reserved-headroom ceiling before it is ever registered as in-flight.
  // `source` and `userAgent` are untrusted labels — they select a ceiling and
  // a crawl identity, never authorisation (T-04-06). The refusal body carries
  // no internal counts or ceilings (T-04-05); those stay in Railway logs.
  if (isAtCapacity(activeFullScans.size, source)) {
    console.log(`[full-scan-async] refused: scanId=${scanId} source=${source ?? "public"} prospectId=${prospectId ?? "n/a"} (at capacity)`);
    res.status(503).json({ error: "At capacity", retryAfterSeconds: CAPACITY_RETRY_AFTER_SECONDS });
    return;
  }

  // Return immediately — scan runs in background
  res.json({ accepted: true, scanId });

  // Run full scan in background
  const pageLimit = Math.min(maxPages, 7);
  const supabase = getSupabase();

  // Register so shutdown/crash handlers can mark this scan failed
  activeFullScans.set(scanId, supabase);

  // Hard ceiling: mark failed if not finished within 15 minutes
  const scanTimeout = setTimeout(async () => {
    if (activeFullScans.has(scanId)) {
      console.error(`[full-scan-async] Scan ${scanId} timed out after 15 minutes`);
      activeFullScans.delete(scanId);
      await failScan(scanId, supabase, "Full scan timed out after 15 minutes");
    }
  }, 15 * 60 * 1000);

  try {
    console.log(`[full-scan-async] Starting: ${url} (scan ${scanId}, max ${pageLimit} pages)`);

    // Chrome stays open for the discovery and every page, then closes.
    const scanResults = await withBrowser(async () => {
      const pageUrls = await discoverPages({ startUrl: url, maxPages: pageLimit, userAgent });
      console.log(`[full-scan-async] Discovered ${pageUrls.length} pages`);

      const pages: ScanPageResultWithScreenshot[] = [];
      for (const pageUrl of pageUrls) {
        console.log(`[full-scan-async] Scanning: ${pageUrl}`);
        // Only the homepage (discoverPages returns the start URL first) feeds the
        // design pass, so only it gets the bands.
        pages.push(await scanPage({ url: pageUrl, userAgent, nicheSlice: nicheSlice ?? undefined, designBands: pages.length === 0 }));
      }
      return pages;
    });

    const results = scanResults.map((s) => s.result);
    const scores = aggregateScores(results);
    const summary = buildSummary(results);

    // Upload screenshots
    let screenshots: Record<string, ScreenshotInfo> | null = null;
    try {
      const screenshotEntries: [string, ScreenshotInfo][] = [];
      for (let i = 0; i < scanResults.length; i++) {
        const { result: pageResult, screenshotBuffer, overlays } = scanResults[i];
        if (!screenshotBuffer) continue;
        const uploaded = await uploadScreenshot(supabase, scanId, i, screenshotBuffer);
        if (uploaded) {
          screenshotEntries.push([
            pageResult.url,
            { path: uploaded.path, url: uploaded.url, overlays },
          ]);
        }
      }
      if (screenshotEntries.length > 0) {
        screenshots = Object.fromEntries(screenshotEntries);
      }
      console.log(`[full-scan-async] Uploaded ${screenshotEntries.length} screenshots`);
    } catch (err) {
      console.error("[full-scan-async] Screenshot upload failed:", err);
    }

    // ── Design AI analysis (with 24h domain cache) ────────────────────
    const domain = new URL(url).hostname;
    let designAnalysis: DesignAnalysis | null = null;

    // Use the first page's design screenshot buffer (viewport-only, ~150KB) to avoid
    // fetching a large image from Supabase. Fall back to URL if buffer unavailable.
    const firstDesignBuffer = scanResults[0]?.designScreenshotBuffer ?? null;
    const firstBandBuffers = scanResults[0]?.designBandBuffers ?? [];
    const firstScreenshotUrl = screenshots
      ? Object.values(screenshots)[0]?.url ?? null
      : null;

    if (firstDesignBuffer || firstScreenshotUrl) {
      // 24h domain cache. Language and pass version are filtered in the query,
      // before the one-row limit, so a row the pass cannot reuse never hides one
      // it can.
      const cachedAnalysis = await findCachedDesignAnalysis(supabase, domain, toDesignLanguage(locale));
      if (cachedAnalysis) {
        designAnalysis = cachedAnalysis;
        console.log(`[full-scan-async] Design AI cache hit for ${domain}`);
      } else {
        const designStartedAt = Date.now();
        designAnalysis = await generateDesignAnalysis(domain, firstScreenshotUrl ?? "", firstDesignBuffer, locale, firstBandBuffers);
        console.log(
          `[full-scan-async] Design AI analysis: score=${designAnalysis?.overallScore ?? "null"} in ${Date.now() - designStartedAt}ms, bands=${firstBandBuffers.length}`
        );
      }
    }

    // Merge AI design issues into results and re-compute design scores
    const aiDesignIssues: Issue[] = designAnalysis ? designFindingsToIssues(designAnalysis) : [];

    // Apply AI design score to page scores (first page gets AI score, others get HTML-only)
    const resultsWithDesign = results.map((page, i) => {
      const htmlDesignIssues = page.issues.filter((iss) => iss.category === "design");
      const htmlDeduction = htmlDesignIssues.reduce((sum, iss) => sum + iss.impact, 0);
      const htmlDesignScore = Math.max(0, Math.min(100, Math.round(100 - htmlDeduction)));

      let designScore: number;
      if (i === 0 && designAnalysis) {
        designScore = Math.round(htmlDesignScore * 0.4 + designAnalysis.overallScore * 0.6);
      } else {
        designScore = htmlDesignScore;
      }
      designScore = Math.max(0, Math.min(100, designScore));

      // Merge AI issues into first page only
      const mergedIssues = i === 0
        ? [...page.issues, ...dedupeDesignFindingIssues(aiDesignIssues, page.issues)]
        : page.issues;

      const overall = Math.round(
        page.scores.performance! * 0.25 +
        (page.scores.seo ?? 0) * 0.25 +
        page.scores.accessibility * 0.15 +
        page.scores.content * 0.15 +
        (page.scores.security ?? 0) * 0.10 +
        designScore * 0.10
      );

      return {
        ...page,
        issues: mergedIssues,
        scores: { ...page.scores, design: designScore, overall },
      };
    });

    // Enhance with AI
    const allIssues = resultsWithDesign.flatMap((r) => r.issues);
    const avgLoadTime = resultsWithDesign.length > 0
      ? resultsWithDesign.reduce((sum, r) => sum + r.loadTimeMs, 0) / resultsWithDesign.length
      : 0;

    const AI_CALL_TIMEOUT = 45_000; // full scan allows a bit more time per call
    const altLocale = otherLocale(locale);
    const [primaryAi, altAi, salesBrief] = await Promise.all([
      runLocaleAiPipeline(domain, scores, summary, resultsWithDesign, allIssues, avgLoadTime, locale, AI_CALL_TIMEOUT),
      runLocaleAiPipeline(domain, scores, summary, resultsWithDesign, allIssues, avgLoadTime, altLocale, AI_CALL_TIMEOUT),
      withTimeout(generateSalesBrief(domain, scores, summary, resultsWithDesign), AI_CALL_TIMEOUT, null),
    ]);

    summary.verdict = primaryAi.executiveSummary;

    // Apply primary-locale issue overrides to pages
    const enhancedResults = resultsWithDesign.map((page) => ({
      ...page,
      issues: page.issues.map((issue) => {
        const ov = primaryAi.issueOverrides[issue.id];
        if (!ov) return issue;
        return {
          ...issue,
          ...(ov.title ? { title: ov.title } : {}),
          ...(ov.description ? { description: ov.description } : {}),
          ...(ov.recommendation ? { recommendation: ov.recommendation } : {}),
          ...(ov.whyItMatters ? { whyItMatters: ov.whyItMatters } : {}),
        };
      }),
    }));

    summary.topIssues = enhancedResults.flatMap((p) => p.issues).slice(0, 10);

    const costEstimate = primaryAi.costEstimate;
    const quickWins = primaryAi.quickWins;
    const websitePersonality = primaryAi.websitePersonality;
    const visitorExperience = primaryAi.visitorExperience;

    const aiContentAlt = {
      locale: altAi.locale,
      executiveSummary: altAi.executiveSummary,
      visitorExperience: altAi.visitorExperience,
      costEstimate: altAi.costEstimate,
      quickWins: altAi.quickWins,
      websitePersonality: altAi.websitePersonality,
    };
    const issuesAlt = {
      locale: altAi.locale,
      byId: altAi.issueOverrides,
    };

    console.log(`[full-scan-async] AI enhanced: ${url} (primary=${locale}, alt=${altLocale})`);

    const saved = await saveCompletedScan(scanId, {
      write: async () => {
        const { error } = await supabase
          .from("scans")
          .update({
            status: "completed",
            scores,
            summary,
            pages: enhancedResults,
            screenshots,
            cost_estimate: costEstimate,
            quick_wins: quickWins,
            website_personality: websitePersonality,
            visitor_experience: visitorExperience,
            ai_content_alt: aiContentAlt,
            issues_alt: issuesAlt,
            sales_brief: salesBrief,
            // Carries passVersion (DesignAnalysis requires it), also on a cache hit.
            design_ai_analysis: designAnalysis,
            design_ai_analyzed_at: designAnalysis ? new Date().toISOString() : null,
            completed_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          })
          .eq("id", scanId);
        return { error };
      },
      markFailed: (reason) => failScan(scanId, supabase, reason),
    });

    clearTimeout(scanTimeout);
    activeFullScans.delete(scanId);
    if (!saved.ok) return;
    console.log(`[full-scan-async] Completed: ${url} — overall ${scores.overall}`);

    // Own-site facts (Phase 9, D-9-R6): a SECOND update, deliberately not part of
    // the completed update above. That update now fails the scan when the database
    // refuses it, so naming the new column there would turn every public scan on a
    // database without migration 023 into a failed scan. Here the worst case is a
    // missing facts column. Awaited before the callback so anything reading the row downstream
    // sees the facts. storeOwnSiteFacts never throws and is time-bounded, and it
    // runs after the in-flight entry and timer are cleared so a slow write cannot
    // let the timeout mark a completed scan failed. With no slice it does nothing.
    await storeOwnSiteFacts(
      { scanId, slice: nicheSlice, outcomes: scanResults.map((s) => s.ownSiteHarvest) },
      {
        aggregate: aggregateOwnSite,
        write: async (id, facts) => {
          const { error } = await supabase.from("scans").update({ own_site_facts: facts }).eq("id", id);
          return { error };
        },
      }
    );

    // Notify the Next.js app to send the report-ready email
    const callbackUrl = process.env.CALLBACK_URL;
    const apiKey = process.env.SCANNER_API_KEY;
    if (callbackUrl && apiKey) {
      fetch(callbackUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({ scanId }),
        signal: AbortSignal.timeout(10_000),
      }).catch((err) => {
        console.error("[full-scan-async] Failed to trigger report email:", err);
      });
    }
  } catch (error) {
    clearTimeout(scanTimeout);
    activeFullScans.delete(scanId);
    console.error(`[full-scan-async] Failed:`, error);
    await failScan(scanId, supabase, error instanceof Error ? error.message : "Full scan failed");
  }
});

// ── Helpers ────────────────────────────────────────────────────────

function aggregateScores(pages: PageResult[]): ScanScores {
  if (pages.length === 0) {
    return { overall: 0, accessibility: 0, content: 0, seo: 0, performance: 0, security: 0, design: 0 };
  }

  const avg = (key: keyof ScanScores) =>
    Math.round(pages.reduce((sum, p) => sum + (p.scores[key] ?? 0), 0) / pages.length);

  const accessibility = avg("accessibility");
  const content = avg("content");
  const seo = avg("seo");
  const performance = avg("performance");
  const security = avg("security");
  const design = avg("design");

  const overall = Math.round(
    performance * 0.25 +
    seo * 0.25 +
    accessibility * 0.15 +
    content * 0.15 +
    security * 0.10 +
    design * 0.10
  );

  return { overall, accessibility, content, seo, performance, security, design };
}

function buildSummary(pages: PageResult[]): ScanSummary {
  const allIssues = pages.flatMap((p) => p.issues);
  const criticalIssues = allIssues.filter((i) => i.severity === "critical").length;
  const majorIssues = allIssues.filter((i) => i.severity === "major").length;

  // Deduplicate issues by ID and take top ones sorted by impact
  const seen = new Set<string>();
  const topIssues: Issue[] = [];
  const sorted = [...allIssues].sort((a, b) => b.impact - a.impact);
  for (const issue of sorted) {
    if (!seen.has(issue.id) && topIssues.length < 10) {
      seen.add(issue.id);
      topIssues.push(issue);
    }
  }

  // Generate a plain-language verdict (single source: lib/scoring.ts, DRA-06)
  const scores = pages.length === 1 ? pages[0].scores : aggregateScores(pages);
  const verdict = computeVerdict(scores, criticalIssues);

  return {
    totalPages: pages.length,
    totalIssues: allIssues.length,
    criticalIssues,
    majorIssues,
    topIssues,
    verdict,
  };
}

// ── Server startup ─────────────────────────────────────────────────

const server = app.listen(PORT, () => {
  console.log(`Scanner service running on port ${PORT}`);
});

// Graceful shutdown
async function shutdown() {
  console.log("Shutting down...");
  for (const [id, sb] of activeFullScans) {
    console.log(`[shutdown] Marking scan ${id} as failed (service restarting)`);
    await failScan(id, sb, "Service restarted during scan");
  }
  activeFullScans.clear();
  await closeBrowser();
  server.close(() => process.exit(0));
}

process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);

process.on("uncaughtException", async (err) => {
  console.error("[process] Uncaught exception:", err);
  for (const [id, sb] of activeFullScans) {
    await failScan(id, sb, "Service crashed during scan");
  }
  process.exit(1);
});

process.on("unhandledRejection", (reason) => {
  console.error("[process] Unhandled rejection:", reason);
});
