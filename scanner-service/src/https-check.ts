/**
 * Does the site answer over HTTPS with a valid certificate?
 *
 * Asked only when a page loaded over HTTP. Many sites have working HTTPS but no
 * redirect to it; Chrome often tries HTTPS first, so their owner sees a padlock
 * and "your site has no HTTPS" reads as wrong.
 *
 * Any HTTP status counts: an answer at all proves the TLS handshake worked.
 * A site that sends HTTPS visitors back to HTTP does not count. Node's fetch
 * refuses an expired or mismatched certificate, which is what a browser does too.
 */
const TRIES = 2;
const TIMEOUT_MS = 8_000;
const MAX_REDIRECTS = 5;

export async function worksOverHttps(pageUrl: string, doFetch: typeof fetch = fetch): Promise<boolean> {
  const start = new URL(pageUrl);
  if (start.port && start.port !== "80") return false;
  start.protocol = "https:";
  start.port = "";
  for (let attempt = 0; attempt < TRIES; attempt++) {
    try {
      const signal = AbortSignal.timeout(TIMEOUT_MS);
      let url = start;
      for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
        const res = await doFetch(url.href, { redirect: "manual", signal });
        await res.body?.cancel().catch(() => {});
        const location = res.status >= 300 && res.status < 400 ? res.headers.get("location") : null;
        if (!location) return true;
        url = new URL(location, url);
        if (url.protocol !== "https:") return false;
        // Another site's certificate says nothing about this one.
        if (bareHost(url) !== bareHost(start)) return false;
      }
      return false;
    } catch {
      // Refused, timed out or a bad certificate: try once more, then it does not work.
    }
  }
  return false;
}

const bareHost = (url: URL) => url.hostname.replace(/^www\./, "");
