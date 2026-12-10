// The 24-hour design pass cache (spec 2026-12-09, S2). Both scan paths read
// through this one function, so their filters cannot drift apart. Only a type
// import from a package, so the root Vitest suite can test it with a fake
// client (lib/scanner-design-cache.test.ts).
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  DESIGN_PASS_VERSION,
  normalizeCachedDesignAnalysis,
  type DesignAnalysis,
  type DesignLanguage,
} from "./design-findings";

export const DESIGN_CACHE_HOURS = 24;

/**
 * The newest design analysis for this domain from the last 24 hours, written in
 * `language` by the current pass version, or null.
 *
 * The language and version filters are part of the query, before `.limit(1)`.
 * Filtered afterwards, a row in the other language or from pass 1 could take
 * the one slot and hide a usable row, and the scan would pay for a fresh model
 * call. The row is still re-validated by normalizeCachedDesignAnalysis, so junk
 * is a miss either way.
 */
export async function findCachedDesignAnalysis(
  supabase: SupabaseClient,
  domain: string,
  language: DesignLanguage,
  now: number = Date.now()
): Promise<DesignAnalysis | null> {
  const since = new Date(now - DESIGN_CACHE_HOURS * 60 * 60 * 1000).toISOString();
  const { data, error } = await supabase
    .from("scans")
    .select("design_ai_analysis, design_ai_analyzed_at")
    .eq("domain", domain)
    .not("design_ai_analysis", "is", null)
    .eq("design_ai_analysis->>language", language)
    .eq("design_ai_analysis->>passVersion", String(DESIGN_PASS_VERSION))
    .gte("design_ai_analyzed_at", since)
    .order("design_ai_analyzed_at", { ascending: false })
    .limit(1)
    .single();
  // PGRST116 is "no row", the normal miss. Anything else (a bad filter, a
  // database error) also reads as a miss, but must show in the scan log, or a
  // broken filter would silently cost a model call on every scan.
  if (error && error.code !== "PGRST116") {
    console.warn(`[design-cache] Lookup failed for ${domain} (${error.code ?? "no code"}): ${error.message}`);
  }
  return normalizeCachedDesignAnalysis(data?.design_ai_analysis, language);
}
