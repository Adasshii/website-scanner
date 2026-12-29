import { describe, expect, it, vi } from "vitest";
import { worksOverHttps } from "../scanner-service/src/https-check";

const answers = (...list: Array<Response | Error>) =>
  vi.fn(async () => {
    const next = list.shift();
    if (!next || next instanceof Error) throw next ?? new Error("no more answers");
    return next;
  }) as unknown as typeof fetch & ReturnType<typeof vi.fn>;
const to = (location: string) => new Response(null, { status: 301, headers: { location } });

describe("worksOverHttps", () => {
  it("asks the https address of the same page", async () => {
    const f = answers(new Response("ok"));
    expect(await worksOverHttps("http://www.voorbeeld.nl/a", f)).toBe(true);
    expect(f.mock.calls[0][0]).toBe("https://www.voorbeeld.nl/a");
  });
  it("counts a refusal: the certificate was still good", async () => {
    expect(await worksOverHttps("http://voorbeeld.nl/", answers(new Response("", { status: 403 })))).toBe(true);
  });
  it("follows a redirect to www", async () => {
    expect(await worksOverHttps("http://voorbeeld.nl/", answers(to("https://www.voorbeeld.nl/"), new Response("ok")))).toBe(true);
  });
  it("does not count a site that sends visitors back to http, or to another site", async () => {
    expect(await worksOverHttps("http://voorbeeld.nl/", answers(to("http://voorbeeld.nl/")))).toBe(false);
    expect(await worksOverHttps("http://voorbeeld.nl/", answers(to("https://hosting.example/")))).toBe(false);
  });
  it("tries twice before it says no", async () => {
    expect(await worksOverHttps("http://voorbeeld.nl/", answers(new Error("timeout"), new Response("ok")))).toBe(true);
    expect(await worksOverHttps("http://voorbeeld.nl/", answers(new Error("bad cert"), new Error("bad cert")))).toBe(false);
  });
});
