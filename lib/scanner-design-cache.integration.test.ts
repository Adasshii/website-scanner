/**
 * findCachedDesignAnalysis against the LOCAL Supabase (127.0.0.1:54321).
 * PRECONDITION: local Supabase running, nobody else running integration tests.
 * Proves the ->> JSON filters run in PostgREST before the one-row limit.
 */
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createServerClient } from "@/lib/supabase";
import { useLocalSupabase } from "@/tests/helpers/prospect-fixtures";
import { findCachedDesignAnalysis } from "../scanner-service/src/design-cache";

// eslint-disable-next-line react-hooks/rules-of-hooks
useLocalSupabase();

const DOMAIN = `test-design-cache-${crypto.randomUUID().slice(0, 8)}.nl`;
let sb: SupabaseClient;
const ids: string[] = [];

beforeAll(() => {
  sb = createServerClient();
});

afterEach(async () => {
  if (ids.length === 0) return;
  const { error } = await sb.from("scans").delete().in("id", ids.splice(0));
  if (error) throw error;
});

async function seed(analysis: Record<string, unknown>, minutesAgo: number): Promise<void> {
  const { data, error } = await sb
    .from("scans")
    .insert({
      url: `https://${DOMAIN}`,
      domain: DOMAIN,
      type: "full",
      status: "completed",
      ip_hash: "test-design-cache",
      prospect_id: null,
      design_ai_analysis: analysis,
      design_ai_analyzed_at: new Date(Date.now() - minutesAgo * 60_000).toISOString(),
    })
    .select("id")
    .single();
  if (error) throw error;
  ids.push(data.id as string);
}

describe("findCachedDesignAnalysis on the local database", () => {
  it("skips a newer pass-1 row and returns the older pass-2 row", async () => {
    await seed({ overallScore: 41, language: "en", findings: [] }, 5);
    await seed({ overallScore: 77, language: "en", passVersion: 2, findings: [] }, 60);
    const hit = await findCachedDesignAnalysis(sb, DOMAIN, "en");
    expect(hit?.overallScore).toBe(77);
    expect(hit?.passVersion).toBe(2);
  });

  it("skips a newer row in the other language", async () => {
    await seed({ overallScore: 50, language: "nl", passVersion: 2, findings: [] }, 5);
    await seed({ overallScore: 66, language: "en", passVersion: 2, findings: [] }, 60);
    expect((await findCachedDesignAnalysis(sb, DOMAIN, "en"))?.overallScore).toBe(66);
    expect((await findCachedDesignAnalysis(sb, DOMAIN, "nl"))?.overallScore).toBe(50);
  });

  it("misses when only pass-1 rows exist", async () => {
    await seed({ overallScore: 41, language: "en", findings: [] }, 5);
    expect(await findCachedDesignAnalysis(sb, DOMAIN, "en")).toBeNull();
  });
});
