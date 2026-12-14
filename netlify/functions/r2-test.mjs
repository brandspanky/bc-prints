// Admin check: is every print file in the private R2 bucket, and can it be fetched?
// Never returns keys. Usage: /api/r2-test?token=<ADMIN_TOKEN>[&action=list|check|link&id=p17]
import { r2Configured, r2List, r2SignedUrl, printFileFor } from "../lib/r2.mjs";
import { PRINTS } from "../lib/catalog.mjs";

// Catalog id -> master file name.
// Every print in the checkout catalog, so this list never goes stale.
export const MASTERS = Object.fromEntries(Object.entries(PRINTS).map(([id, p]) => [id, p.master]));

const json = (body, status = 200) =>
  new Response(JSON.stringify(body, null, 2), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });

function safeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let out = 0;
  for (let i = 0; i < a.length; i++) out |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return out === 0;
}

export default async (req) => {
  const url = new URL(req.url);
  if (!process.env.ADMIN_TOKEN || !safeEqual(url.searchParams.get("token") || "", process.env.ADMIN_TOKEN))
    return json({ error: "Not authorized" }, 401);
  if (!r2Configured()) {
    const e = process.env;
    return json({ error: "R2 variables missing", present: {
      R2_ACCOUNT_ID: !!e.R2_ACCOUNT_ID, R2_ACCESS_KEY_ID: !!e.R2_ACCESS_KEY_ID,
      R2_SECRET_ACCESS_KEY: !!e.R2_SECRET_ACCESS_KEY, R2_BUCKET: !!e.R2_BUCKET } }, 500);
  }
  const action = url.searchParams.get("action") || "check";
  try {
    if (action === "list") return json({ files: await r2List() });
    if (action === "link") {
      const m = MASTERS[url.searchParams.get("id")];
      if (!m) return json({ error: "Unknown print id" }, 400);
      return json({ file: printFileFor(m), url: r2SignedUrl(printFileFor(m), { expires: 600 }) });
    }
    // check: compare bucket to catalog, and test one real download
    const files = await r2List();
    const have = new Map(files.map((f) => [f.key, f.size]));
    const missing = [], found = [];
    for (const [id, m] of Object.entries(MASTERS)) {
      const f = printFileFor(m);
      (have.has(f) ? found : missing).push({ id, file: f });
    }
    const expected = new Set(Object.values(MASTERS).map(printFileFor));
    const extra = files.filter((f) => !expected.has(f.key)).map((f) => f.key);
    let download = null;
    if (found.length) {
      const res = await fetch(r2SignedUrl(found[0].file, { expires: 120 }), { headers: { Range: "bytes=0-3" } });
      const b = new Uint8Array(await res.arrayBuffer());
      download = { file: found[0].file, status: res.status, isJpeg: b[0] === 0xff && b[1] === 0xd8 };
    }
    return json({ inBucket: files.length, catalog: Object.keys(MASTERS).length, matched: found.length, missing, extra, download });
  } catch (e) {
    return json({ error: e.message }, 502);
  }
};

export const config = { path: "/api/r2-test" };
