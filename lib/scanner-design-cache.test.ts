/**
 * design-cache.ts: the 24 h design pass cache (spec S2). A fake client records
 * the query; nothing touches a database.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import type { SupabaseClient } from "@supabase/supabase-js";
import { DESIGN_CACHE_HOURS, findCachedDesignAnalysis } from "../scanner-service/src/design-cache";
import { DESIGN_PASS_VERSION } from "../scanner-service/src/design-findings";

type Call = { method: string; args: unknown[] };

function failingSupabase(code: string) {
  const chain: Record<string, unknown> = {};
  for (const method of ["from", "select", "eq", "not", "gte", "order", "limit"]) chain[method] = () => chain;
  chain.single = async () => ({ data: null, error: { code, message: `error ${code}` } });
  return chain as unknown as SupabaseClient;
}

function fakeSupabase(storedRow: unknown) {
  const calls: Call[] = [];
  const chain: Record<string, unknown> = {};
  for (const method of ["from", "select", "eq", "not", "gte", "order", "limit"]) {
    chain[method] = (...args: unknown[]) => {
      calls.push({ method, args });
      return chain;
    };
  }
  chain.single = async () => {
    calls.push({ method: "single", args: [] });
    return storedRow === null
      ? { data: null, error: { code: "PGRST116", message: "no rows" } }
      : { data: { design_ai_analysis: storedRow, design_ai_analyzed_at: "2026-12-10T11:00:00.000Z" }, error: null };
  };
  return { client: chain as unknown as SupabaseClient, calls };
}

const NOW = Date.parse("2026-12-10T12:00:00.000Z");
const ROW = { overallScore: 70, language: "nl", passVersion: 2, findings: [] };

describe("findCachedDesignAnalysis", () => {
  it("filters on language and pass version inside the query, before the one-row limit", async () => {
    const { client, calls } = fakeSupabase(ROW);
    await findCachedDesignAnalysis(client, "example.nl", "nl", NOW);

    const at = (method: string, first?: unknown) =>
      calls.findIndex((c) => c.method === method && (first === undefined || c.args[0] === first));
    const language = at("eq", "design_ai_analysis->>language");
    const version = at("eq", "design_ai_analysis->>passVersion");
    const limit = at("limit");

    expect(language).toBeGreaterThan(-1);
    expect(version).toBeGreaterThan(-1);
    expect(calls[language].args[1]).toBe("nl");
    expect(calls[version].args[1]).toBe(String(DESIGN_PASS_VERSION));
    expect(limit).toBeGreaterThan(language);
    expect(limit).toBeGreaterThan(version);
    expect(calls[limit].args[0]).toBe(1);
    expect(calls[calls.length - 1].method).toBe("single");
  });

  it("keeps the domain, non-null and 24 hour filters and the newest-first order", async () => {
    const { client, calls } = fakeSupabase(ROW);
    await findCachedDesignAnalysis(client, "example.nl", "en", NOW);
    expect(calls[0]).toEqual({ method: "from", args: ["scans"] });
    expect(calls).toContainEqual({ method: "eq", args: ["domain", "example.nl"] });
    expect(calls).toContainEqual({ method: "not", args: ["design_ai_analysis", "is", null] });
    expect(calls).toContainEqual({ method: "gte", args: ["design_ai_analyzed_at", "2026-12-09T12:00:00.000Z"] });
    expect(calls).toContainEqual({ method: "order", args: ["design_ai_analyzed_at", { ascending: false }] });
    expect(DESIGN_CACHE_HOURS).toBe(24);
  });

  it("returns the analysis, with its pass version, on a hit", async () => {
    const { client } = fakeSupabase(ROW);
    expect(await findCachedDesignAnalysis(client, "example.nl", "nl", NOW)).toEqual({
      overallScore: 70,
      language: "nl",
      passVersion: 2,
      findings: [],
    });
  });

  it("returns null when no row matches", async () => {
    const { client } = fakeSupabase(null);
    expect(await findCachedDesignAnalysis(client, "example.nl", "nl", NOW)).toBeNull();
  });

  it("still re-validates the row, so an old-version row that slips through is a miss", async () => {
    const { client } = fakeSupabase({ ...ROW, passVersion: 1 });
    expect(await findCachedDesignAnalysis(client, "example.nl", "nl", NOW)).toBeNull();
  });

  describe("errors", () => {
    afterEach(() => {
      vi.restoreAllMocks();
    });

    it("logs a real lookup error and treats it as a miss", async () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      expect(await findCachedDesignAnalysis(failingSupabase("42703"), "example.nl", "nl", NOW)).toBeNull();
      expect(warn).toHaveBeenCalledTimes(1);
      expect(String(warn.mock.calls[0][0])).toContain("[design-cache] Lookup failed for example.nl (42703)");
    });

    it("stays quiet on an ordinary miss (PGRST116, no row)", async () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      expect(await findCachedDesignAnalysis(failingSupabase("PGRST116"), "example.nl", "nl", NOW)).toBeNull();
      expect(warn).not.toHaveBeenCalled();
    });
  });
});

describe("index.ts wiring", () => {
  const INDEX = readFileSync(path.join(process.cwd(), "scanner-service/src/index.ts"), "utf-8");

  it("both design call sites read the cache through findCachedDesignAnalysis", () => {
    expect(INDEX.split("await findCachedDesignAnalysis(supabase, domain,").length - 1).toBe(2);
    expect(INDEX).not.toContain('.select("design_ai_analysis, design_ai_analyzed_at")');
    expect(INDEX).not.toContain("normalizeCachedDesignAnalysis(");
  });

  it("both write-backs store the DesignAnalysis object, which always carries passVersion", () => {
    expect(INDEX.split("design_ai_analysis: designAnalysis").length - 1).toBe(2);
  });
});
