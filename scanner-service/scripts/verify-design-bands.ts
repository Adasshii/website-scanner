/**
 * Real-browser check of the design bands (spec 2026-12-09, S1). Serves the
 * HTML fixtures in ./fixtures/design-bands from disk on 127.0.0.1 and runs
 * captureScreens() on them in Playwright's Chromium, with the scanner's own
 * 1280 x 720 viewport. Never touches a live site or any database.
 *
 * Run from scanner-service/:  npx tsx scripts/verify-design-bands.ts
 * Exit code 0 and "ALL PASS" means every check held.
 */
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { chromium, type Browser, type Page } from "playwright";
import { captureScreens, type CapturedScreens } from "../src/scanner";
import { designScrollStops } from "../src/design-bands";

const FIXTURES = path.join(__dirname, "fixtures", "design-bands");

/** Width and height from a JPEG's start-of-frame marker. */
function jpegSize(buf: Buffer): { width: number; height: number } {
  let i = 2;
  while (i + 9 < buf.length) {
    if (buf[i] !== 0xff) throw new Error(`bad JPEG marker at ${i}`);
    const marker = buf[i + 1];
    const length = buf.readUInt16BE(i + 2);
    const isFrame = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isFrame) return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) };
    i += 2 + length;
  }
  throw new Error("no JPEG frame marker");
}

interface Run {
  page: Page;
  shots: CapturedScreens;
  before: Buffer;
  close: () => Promise<void>;
}

async function run(browser: Browser, url: string, designBands: boolean): Promise<Run> {
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const page = await context.newPage();
  await page.goto(url, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(500);
  // What image 1 must be: the same capture, taken before captureScreens could scroll.
  const before = (await page.screenshot({ fullPage: false, type: "jpeg", quality: 50 })) as Buffer;
  const shots = await captureScreens(page, [], { designBands });
  return { page, shots, before, close: () => context.close() };
}

function checkImageOne(shots: CapturedScreens): void {
  assert.ok(shots.designScreenshotBuffer, "image 1 exists");
  assert.deepEqual(jpegSize(shots.designScreenshotBuffer), { width: 1280, height: 720 }, "image 1 is 1280 x 720");
}

/** The colour at (x, y) of a JPEG, read by the browser itself, so no image library is needed. */
async function pixelAt(page: Page, jpeg: Buffer, x: number, y: number): Promise<[number, number, number]> {
  return page.evaluate(
    async ({ data, x, y }) => {
      const img = new Image();
      img.src = `data:image/jpeg;base64,${data}`;
      await img.decode();
      const canvas = document.createElement("canvas");
      canvas.width = img.width;
      canvas.height = img.height;
      const ctx = canvas.getContext("2d")!;
      ctx.drawImage(img, 0, 0);
      const [r, g, b] = ctx.getImageData(x, y, 1, 1).data;
      return [r, g, b] as [number, number, number];
    },
    { data: jpeg.toString("base64"), x, y }
  );
}

function bandSizes(shots: CapturedScreens): Array<{ width: number; height: number }> {
  const sizes = shots.designBandBuffers.map(jpegSize);
  for (const size of sizes) assert.ok(Math.max(size.width, size.height) <= 1568, "band long edge at most 1,568");
  return sizes;
}

async function main(): Promise<void> {
  const server = createServer(async (req, res) => {
    const name = path.basename(new URL(req.url ?? "/", "http://127.0.0.1").pathname);
    try {
      const body = await readFile(path.join(FIXTURES, name));
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(body);
    } catch {
      res.writeHead(404);
      res.end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const browser = await chromium.launch();

  try {
    // Tall page: image 1 untouched by the scroll, two full bands, scroll capped,
    // back at the top, and the pop-up that opened on scroll closed again.
    {
      const r = await run(browser, `${base}/tall.html`, true);
      checkImageOne(r.shots);
      assert.ok(r.before.equals(r.shots.designScreenshotBuffer!), "image 1 equals the capture taken before any scrolling");
      assert.ok(r.shots.screenshotBuffer, "full-page screenshot exists");
      assert.equal(jpegSize(r.shots.screenshotBuffer!).height, 3280, "full-page screenshot is the whole page");
      assert.deepEqual(bandSizes(r.shots), [{ width: 1280, height: 1000 }, { width: 1280, height: 1000 }], "two 1280 x 1000 bands");
      const maxScrollY = await r.page.evaluate(() => (window as unknown as { __maxScrollY: number }).__maxScrollY);
      assert.ok(maxScrollY > 0 && maxScrollY <= 2000, `scrolled, but never below 2,720 px (max scrollY ${maxScrollY})`);
      assert.equal(await r.page.evaluate(() => window.scrollY), 0, "back at the top");
      assert.equal(await r.page.evaluate(() => document.getElementById("late-popup")), null, "scroll pop-up dismissed");
      await r.close();
      console.log("PASS tall");
    }

    // Same page without bands: no scroll at all, as before this change.
    {
      const r = await run(browser, `${base}/tall.html`, false);
      checkImageOne(r.shots);
      assert.equal(r.shots.designBandBuffers.length, 0, "no bands when not asked");
      assert.equal(await r.page.evaluate(() => (window as unknown as { __maxScrollY: number }).__maxScrollY), 0, "no scroll when not asked");
      await r.close();
      console.log("PASS tall without bands");
    }

    // Endless feed: the scroll stops are fixed from the starting height (1,500 px),
    // so the feed that grows at the deepest stop is not followed.
    {
      const r = await run(browser, `${base}/endless.html`, true);
      checkImageOne(r.shots);
      const deepestStop = designScrollStops(1500).at(-1);
      assert.equal(deepestStop, 780, "deepest stop for a 1,500 px page");
      const maxScrollY = await r.page.evaluate(() => (window as unknown as { __maxScrollY: number }).__maxScrollY);
      assert.equal(maxScrollY, deepestStop, `endless feed: max scrollY ${maxScrollY} is the deepest stop fixed before scrolling`);
      assert.ok(
        (await r.page.evaluate(() => document.documentElement.scrollHeight)) > 1500,
        "the feed did grow, so the check above could have failed"
      );
      const sizes = bandSizes(r.shots);
      assert.ok(sizes.length >= 1 && sizes.length <= 2, "one or two bands");
      for (const size of sizes) assert.ok(size.height >= 300 && size.height <= 1000, "band height 300 to 1,000");
      await r.close();
      console.log("PASS endless");
    }

    // A 100vh hero must not stretch into band 1: band 1 starts at 720 px, where the blue section begins.
    {
      const r = await run(browser, `${base}/hero-vh.html`, true);
      checkImageOne(r.shots);
      const [hr, , hb] = await pixelAt(r.page, r.shots.designScreenshotBuffer!, 640, 360);
      assert.ok(hr > 180 && hb < 80, `image 1 shows the red hero (rgb ${hr}, ?, ${hb})`);
      assert.equal(r.shots.designBandBuffers.length, 2, "two bands");
      const [br, , bb] = await pixelAt(r.page, r.shots.designBandBuffers[0], 640, 40);
      assert.ok(bb > 180 && br < 80, `band 1 shows the section after the hero, not a stretched hero (rgb ${br}, ?, ${bb})`);
      await r.close();
      console.log("PASS hero-vh");
    }

    // The second dismiss navigates away: no bands of the other page.
    {
      const r = await run(browser, `${base}/navigate.html`, true);
      checkImageOne(r.shots);
      assert.ok(r.page.url().endsWith("/tiny.html"), `the pop-up navigated (now ${r.page.url()})`);
      assert.equal(r.shots.designBandBuffers.length, 0, "bands skipped after navigation");
      await r.close();
      console.log("PASS navigate");
    }

    // A scrollspy rewrites the hash on scroll: same page, so the bands stay.
    {
      const r = await run(browser, `${base}/hash.html`, true);
      checkImageOne(r.shots);
      assert.ok(new URL(r.page.url()).hash.length > 1, `the hash changed on scroll (now ${r.page.url()})`);
      assert.deepEqual(bandSizes(r.shots), [{ width: 1280, height: 1000 }, { width: 1280, height: 1000 }], "hash change keeps both bands");
      await r.close();
      console.log("PASS hash");
    }

    // Short pages: a band is cut at the page end; under 300 px it is left out.
    for (const [name, expected] of [
      ["medium.html", [{ width: 1280, height: 1000 }]],
      ["short.html", [{ width: 1280, height: 380 }]],
      ["tiny.html", []],
    ] as const) {
      const r = await run(browser, `${base}/${name}`, true);
      checkImageOne(r.shots);
      assert.deepEqual(bandSizes(r.shots), expected, `${name} bands`);
      await r.close();
      console.log(`PASS ${name}`);
    }

    console.log("ALL PASS");
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
