import { createServer, type Server } from "node:http";
import { createRequire } from "node:module";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { checkMobileUsability } from "../scanner-service/src/mobile";

// Playwright is a dependency of scanner-service, not of this package, so it is loaded from there and typed by its use.
type Browser = Parameters<typeof checkMobileUsability>[0];
const { chromium } = createRequire(new URL("../scanner-service/package.json", import.meta.url))("playwright") as {
  chromium: { launch(): Promise<Browser> };
};

// A real browser: these rules are about what a phone really does, which no fake can show.
const page = (css: string) =>
  `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1,minimum-scale=1"><style>${css}</style><body><div style="width:900px;height:50px">breed</div><p>Tekst</p></body>`;
const PAGES: Record<string, string> = {
  "/wide": page(""),
  "/html-hidden": page("html{overflow-x:hidden}"),
  "/body-hidden": page("body{overflow-x:hidden}"),
  "/html-clip": page("html,body{overflow-x:clip}"),
  "/smooth": page("html{scroll-behavior:smooth}"),
};
let browser: Browser;
let server: Server;
let base = "";

beforeAll(async () => {
  server = createServer((req, res) => {
    res.setHeader("content-type", "text/html");
    res.end(PAGES[req.url ?? ""] ?? "");
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  browser = await chromium.launch();
}, 30_000);
afterAll(async () => {
  await browser?.close();
  server?.close();
});

const overflows = async (path: string) =>
  (await checkMobileUsability(browser, base + path)).issues.some((i) => i.id === "design-mobile-overflow");

describe("checkMobileUsability", () => {
  it.each(["/wide", "/smooth"])("flags %s: a visitor can move the page sideways", async (path) => {
    expect(await overflows(path)).toBe(true);
  }, 20_000);

  it.each(["/html-hidden", "/body-hidden", "/html-clip"])("does not flag %s: the site hides the wide part", async (path) => {
    expect(await overflows(path)).toBe(false);
  }, 20_000);

  it("measures phone speed only when asked", async () => {
    expect((await checkMobileUsability(browser, `${base}/wide`)).phoneVitals).toBeUndefined();
    const { phoneVitals } = await checkMobileUsability(browser, `${base}/wide`, { measureSpeed: true });
    expect(phoneVitals?.lcp).toBeGreaterThan(100); // the 4G delay is really on
    expect(phoneVitals?.lcp).toBeLessThan(4000);
  }, 30_000);
});
