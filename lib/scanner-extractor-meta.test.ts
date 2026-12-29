import { createRequire } from "node:module";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { extractPageData } from "../scanner-service/src/extractor";

type Page = Parameters<typeof extractPageData>[0];
type Browser = { newPage(): Promise<Page>; close(): Promise<void> };
// Playwright is a dependency of scanner-service, not of this package, so it is loaded from there.
const { chromium } = createRequire(new URL("../scanner-service/package.json", import.meta.url))("playwright") as {
  chromium: { launch(): Promise<Browser> };
};

let browser: Browser;
beforeAll(async () => {
  browser = await chromium.launch();
}, 30_000);
afterAll(() => browser?.close());

const read = async (head: string) => {
  const page = await browser.newPage();
  await page.setContent(`<!doctype html><html><head><title>Rozen</title>${head}</head><body><p>Hallo</p></body></html>`);
  return extractPageData(page, "https://voorbeeld.nl/");
};

describe("extractPageData: meta names in any letter case", () => {
  // fsq.nl writes name="DESCRIPTION". HTML ignores the case of a meta name, and so does Google.
  it.each([
    ["small letters", "description", "viewport", "twitter:card"],
    ["capital letters", "DESCRIPTION", "Viewport", "Twitter:Card"],
  ])("reads them in %s", async (_, description, viewport, twitter) => {
    const data = await read(
      `<meta name="${description}" content="Rozen uit Ecuador"><meta name="${viewport}" content="width=device-width"><meta name="${twitter}" content="summary">`,
    );
    expect(data.description).toBe("Rozen uit Ecuador");
    expect(data.hasViewport).toBe(true);
    expect(data.twitterTags).toEqual({ card: "summary" });
  }, 20_000);

  it("still finds nothing when they are not there", async () => {
    const data = await read(`<meta property="og:description" content="x">`);
    expect(data.description).toBe("");
    expect(data.hasViewport).toBe(false);
  }, 20_000);
});
