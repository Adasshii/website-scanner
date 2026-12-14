/**
 * One-off live proof for the quick-scan alt-locale design findings fix.
 * Run under `railway run` so the real service env is injected and no secret is
 * printed. Drives the LOCAL scanner (started separately) exactly as the Next.js
 * quick route does, then reads the row back.
 */
import { createClient } from "@supabase/supabase-js";
import crypto from "node:crypto";

const SCANNER = process.env.LOCAL_SCANNER ?? "http://127.0.0.1:3011";
const URL_TO_SCAN = process.env.PROOF_URL ?? "https://arngren.net";
const LOCALE = process.env.PROOF_LOCALE ?? "nl";

const DESIGN_KEYS = new Set([
  "design-unclear-offer", "design-unclear-audience", "design-no-next-step",
  "design-stock-photos", "design-poor-images", "design-dated-look",
  "design-cluttered", "design-hard-to-read", "design-inconsistent-style",
  "design-cookie-banner-blocking",
]);

async function main() {
  const supabase = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { persistSession: false },
  });
  const scanId = crypto.randomUUID();
  const startedAt = new Date().toISOString();
  const domain = new URL(URL_TO_SCAN).hostname;

  const ins = await supabase.from("scans").insert({
    id: scanId, url: URL_TO_SCAN, domain, type: "quick", status: "scanning",
    pages: [], started_at: startedAt, updated_at: startedAt, locale: LOCALE,
    ip_hash: "proof-quick-alt",
  });
  if (ins.error) throw new Error("insert: " + ins.error.message);
  console.log("scan id", scanId, "locale", LOCALE, URL_TO_SCAN);

  const res = await fetch(`${SCANNER}/api/scan/quick`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${process.env.SCANNER_API_KEY}`,
    },
    body: JSON.stringify({ url: URL_TO_SCAN, scanId, locale: LOCALE }),
  });
  if (!res.ok) throw new Error(`scanner ${res.status}: ${await res.text()}`);
  const result = await res.json();
  console.log("quick response: designAnalysisPending =", result.designAnalysisPending);

  // Exactly what app/api/scan/route.ts writes next.
  const completedAt = new Date().toISOString();
  const upd = await supabase.from("scans").update({
    status: "quick_done", scores: result.scores, summary: result.summary, pages: result.pages,
    screenshots: result.screenshots || null, cost_estimate: result.costEstimate || null,
    quick_wins: result.quickWins || null, website_personality: result.websitePersonality || null,
    visitor_experience: result.visitorExperience || null,
    ai_content_alt: result.aiContentAlt || null, issues_alt: result.issuesAlt || null,
    completed_at: completedAt, updated_at: completedAt,
  }).eq("id", scanId);
  if (upd.error) throw new Error("update: " + upd.error.message);

  const altBefore = (result.issuesAlt?.byId ?? {}) as Record<string, unknown>;
  console.log("issues_alt right after the response: design keys =",
    Object.keys(altBefore).filter((k) => DESIGN_KEYS.has(k)).length,
    "of", Object.keys(altBefore).length, "entries");

  // Wait for the background pass.
  for (let i = 0; i < 60; i++) {
    await new Promise((r) => setTimeout(r, 5000));
    const { data } = await supabase.from("scans")
      .select("design_ai_analyzed_at, pages, issues_alt, scores").eq("id", scanId).single();
    const pages = (data?.pages ?? []) as Array<{ issues: Array<Record<string, string>> }>;
    const found = (pages[0]?.issues ?? []).filter((iss) => DESIGN_KEYS.has(iss.id));
    const alt = ((data?.issues_alt as { locale?: string; byId?: Record<string, Record<string, string>> } | null)?.byId ?? {});
    const altDesign = Object.keys(alt).filter((k) => DESIGN_KEYS.has(k));
    console.log(`t+${(i + 1) * 5}s analyzedAt=${data?.design_ai_analyzed_at ? "set" : "null"} designInPages=${found.length} designInAlt=${altDesign.length}`);
    if (data?.design_ai_analyzed_at && (found.length === 0 || altDesign.length > 0)) {
      console.log("\nalt locale:", (data?.issues_alt as { locale?: string })?.locale);
      console.log("design score:", (data?.scores as { design?: number })?.design);
      for (const iss of found) {
        const a = alt[iss.id] ?? {};
        console.log(`\n--- ${iss.id}`);
        console.log(`  primary title : ${iss.title}`);
        console.log(`  alt     title : ${a.title ?? "(MISSING)"}`);
        console.log(`  primary desc  : ${iss.description}`);
        console.log(`  alt     desc  : ${a.description ?? "(MISSING)"}`);
        console.log(`  primary advice: ${iss.recommendation}`);
        console.log(`  alt     advice: ${a.recommendation ?? "(MISSING)"}`);
        console.log(`  alt     why   : ${a.whyItMatters ?? "(none)"}`);
      }
      console.log("\nrow:", scanId);
      return;
    }
  }
  console.log("gave up waiting; row:", scanId);
}

main().catch((err) => { console.error(err); process.exit(1); });
