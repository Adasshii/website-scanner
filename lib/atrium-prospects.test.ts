import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { parseRegisterBody, registerAtriumProspect } from "./atrium-prospects";

const body = (over: Record<string, unknown> = {}) => ({ name: "Jansen", website: "https://jansen.nl", country: "NL", contactEmail: "jan@jansen.nl", contactEmailType: "named-person", ...over });

/** suppressions: none. prospects: `existing` for the domain lookup; inserts and updates are recorded. */
function fakeSb(existing: { id: string; owner: string } | null) {
  const inserts: unknown[] = [];
  const updates: unknown[] = [];
  const from = vi.fn((table: string) => {
    const b: Record<string, unknown> = {};
    for (const m of ["select", "is", "or", "eq", "limit"]) b[m] = vi.fn(() => b);
    b.maybeSingle = vi.fn(async () => ({ data: table === "prospects" ? existing : null, error: null }));
    b.insert = vi.fn((row: unknown) => {
      inserts.push(row);
      return { select: () => ({ single: async () => ({ data: { id: "p-new" }, error: null }) }) };
    });
    b.update = vi.fn((row: unknown) => {
      updates.push(row);
      const chain = { eq: vi.fn(() => chain), then: (ok: (v: unknown) => unknown) => Promise.resolve({ error: null }).then(ok) };
      return chain;
    });
    return b;
  });
  return { sb: { from } as unknown as SupabaseClient, inserts, updates };
}

describe("Atrium registration with a contact type (Atrium play builder spec, Part 6)", () => {
  it("accepts generic and named-person, and refuses any other type", () => {
    expect(parseRegisterBody(body())).toMatchObject({ ok: true, value: { contactEmail: "jan@jansen.nl", contactEmailType: "named-person" } });
    expect(parseRegisterBody(body({ contactEmail: "info@jansen.nl", contactEmailType: "generic" }))).toMatchObject({ ok: true, value: { contactEmailType: "generic" } });
    expect(parseRegisterBody(body({ contactEmailType: "personal" }))).toEqual({ ok: false, error: 'contactEmailType must be "generic" or "named-person"' });
    expect(parseRegisterBody(body({ contactEmailType: undefined }))).toEqual({ ok: false, error: 'contactEmailType must be "generic" or "named-person"' });
  });

  it("still refuses an address on another domain", () => {
    expect(parseRegisterBody(body({ contactEmail: "jan@gmail.com" }))).toEqual({ ok: false, error: "contactEmail must be on the website's own domain" });
  });

  it("writes a named-person row on insert", async () => {
    const f = fakeSb(null);
    const parsed = parseRegisterBody(body());
    if (!parsed.ok) throw new Error(parsed.error);
    expect(await registerAtriumProspect(f.sb, parsed.value)).toEqual({ kind: "registered", prospectId: "p-new", created: true });
    expect(f.inserts).toEqual([expect.objectContaining({ contact_email: "jan@jansen.nl", contact_email_type: "named-person", owner: "atrium" })]);
  });

  it("stores the type Atrium sent when it reuses its own row", async () => {
    const f = fakeSb({ id: "p-old", owner: "atrium" });
    const parsed = parseRegisterBody(body());
    if (!parsed.ok) throw new Error(parsed.error);
    expect(await registerAtriumProspect(f.sb, parsed.value)).toEqual({ kind: "registered", prospectId: "p-old", created: false });
    expect(f.updates).toEqual([expect.objectContaining({ contact_email: "jan@jansen.nl", contact_email_type: "named-person" })]);
  });
});
