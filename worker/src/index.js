import { SITE } from "./site.js";
// Open Pitmaster: receives anonymous cook summaries (opt-in, from the Smoker integration for the Gravity 980) for the
// open dataset (data/ in github.com/Legal-Copy7045/open-pitmaster, built nightly in one shuffled batch). Format and privacy rules: PRIVACY.md and format/README.md in that repository.
//
// Privacy: this Worker never stores or logs IP addresses, request times or headers. A record is stored with only its
// own fields; the deletion key is stored only as a SHA-256 hash.
//
// Routes:
//   POST   /v1/cooks              {record, key_hash}   -> 201 stored; test records -> 202, not stored
//   DELETE /v1/cooks/<id>         header X-Delete-Key   -> 200 deleted (and listed as deleted for the dataset build)
//   GET    /v1/released                                 -> {records: [...shuffled], deleted: [ids]}
//   GET    /                                            -> what this is
//
// Storage (KV binding COOKS): c:<id> = "" with metadata {r: record}, kept until 30 days after the end of the UTC day it
// arrived (the expiry is rounded to the day, so it doesn't record when the cook came in; the nightly build copies it
// into data/ long before); k:<id> = hash of the deletion key (no expiry: the owner can remove the cook from the
// dataset for as long as it's published); d:<id> = deleted marker (no expiry, so a deleted id can never come back);
// s:released:<YYYY-MM-DD> = that UTC day's snapshot. The daily store counts and the day's deletions live in the
// DailyCap Durable Object (binding CAP); rate limits: RL_UPLOAD for POST, RL for DELETE and the snapshot.

export const CUTS = ["Pork shoulder", "Brisket", "Ribs", "Beef roast", "Poultry", "Sausage", "Fish", "Auto"];
export const SEASONS = ["winter", "spring", "summer", "autumn"];
// "How was it?": cooking outcomes only.
export const TAGS = ["juicy", "tender", "dry", "tough", "undercooked", "just right", "overcooked", "great bark", "soft bark", "good smoke", "too smoky", "too little smoke", "fat rendered", "fat not rendered"];
const DAY = 86400;

const isNum = v => typeof v === "number" && Number.isFinite(v);
const onStep = (v, step) => Math.abs(Math.round(v / step) * step - v) < 1e-6;
const numOrNull = (v, lo, hi, step) => v === null || (isNum(v) && v >= lo && v <= hi && onStep(v, step));
// The step of each number field. A value within a millionth of a step (floating-point noise) is accepted but stored as
// the step itself (snap), so no extra digits are ever kept or published.
export const STEPS = { weight_lb: 0.5, pit_f: 5, target_f: 1, stall_h: 0.1, total_h: 0.1, outside_f: 5 };
const decimals = step => (String(step).split(".")[1] || "").length;
export const snap = (v, step) => Number((Math.round(v / step) * step).toFixed(decimals(step))) + 0;  // + 0: no -0
// Exactly the published fields, numbers snapped to their steps: what is stored and published.
export const cleanRecord = rec => Object.fromEntries(Object.keys(FIELDS).map(k =>
  [k, Object.hasOwn(STEPS, k) && rec[k] !== null ? snap(rec[k], STEPS[k]) : rec[k]]));

// Exactly these fields, these ranges, these steps: anything off its step or extra is refused, so nothing identifying
// can slip through by accident (the integration rounds before sending).
export const FIELDS = {
  v: v => v === 1,
  id: v => typeof v === "string" && /^[0-9a-f]{32}$/.test(v),
  grill: v => v === "gravity980",
  release: v => typeof v === "string" && /^\d{1,3}\.\d{1,3}\.\d{1,4}$/.test(v),
  season: v => SEASONS.includes(v),
  cut: v => CUTS.includes(v),
  weight_lb: v => numOrNull(v, 0.5, 25, 0.5),
  wrapped: v => v === null || typeof v === "boolean",
  pit_f: v => numOrNull(v, 200, 700, 5),
  target_f: v => numOrNull(v, 100, 250, 1),
  stall_h: v => numOrNull(v, 0, 24, 0.1),
  total_h: v => isNum(v) && v >= 0.5 && v <= 36 && onStep(v, 0.1),
  outside_f: v => numOrNull(v, -10, 110, 5),
  rating: v => v === null || (Number.isInteger(v) && v >= 1 && v <= 5),
  tags: v => Array.isArray(v) && v.length <= TAGS.length && v.every(t => TAGS.includes(t)) && new Set(v).size === v.length,
};

export function validate(record) {
  if (!record || typeof record !== "object" || Array.isArray(record)) return "record must be an object";
  const keys = Object.keys(record);
  // (own properties only: "constructor", "__proto__"... are not fields)
  for (const k of keys) if (!Object.hasOwn(FIELDS, k)) return `unexpected field ${k}`;
  for (const [k, ok] of Object.entries(FIELDS)) {
    if (!Object.hasOwn(record, k)) return `missing field ${k}`;
    if (!ok(record[k])) return `bad value for ${k}`;
  }
  // Plausibility: a stall can't be longer than the cook.
  if (record.stall_h !== null && record.stall_h > record.total_h) return "stall longer than the cook";
  return null;
}

async function sha256hex(s) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map(b => b.toString(16).padStart(2, "0")).join("");
}

// Stores per UTC day, counted once for the whole service by one Durable Object (DailyCap below): atomic, so a flood
// from many addresses can't use up the KV write quota (each stored cook is 2 KV writes; the free plan allows 1,000 a
// day, and deletions and the daily snapshot need some too). Real use is a handful a day. The counter holds only the
// day and a number: nothing about who sent what.
export const DAILY_CAP = 150;
// At most this many stores a day from one network (an IPv4 /24 or an IPv6 /48, what one provider customer usually
// holds), so one sender with many addresses can't use up the whole day's cap and lock everyone else out.
export const BLOCK_DAILY = 20;

export class DailyCap {
  constructor(ctx) { this.storage = ctx.storage; }
  // Today's per-network counts, in storage so they survive the object being unloaded. The network is never stored as
  // such: each is keyed by an HMAC under a random key made for the day, and the key and the counts are replaced
  // together when the day changes, so nothing about yesterday's senders is left.
  // At midnight UTC (an alarm set with every count) the day's key and counts are deleted, whether or not anyone
  // uploads the next day; any request from a later day deletes them too.
  async alarm() {
    const b = await this.storage.get("blocks");
    if (b && b.day !== new Date().toISOString().slice(0, 10)) await this.storage.delete("blocks");
  }
  async dropOldBlocks(day) {
    const b = await this.storage.get("blocks");
    if (b && b.day !== day) await this.storage.delete("blocks");
  }
  async blockCounts(day) {
    let b = await this.storage.get("blocks");
    if (!b || b.day !== day) {
      const key = [...crypto.getRandomValues(new Uint8Array(32))].map(x => x.toString(16).padStart(2, "0")).join("");
      b = { day, key, n: {} };
    }
    return b;
  }
  async blockId(b, block) {
    const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(b.key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    const sig = new Uint8Array(await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(block)));
    return [...sig.slice(0, 12)].map(x => x.toString(16).padStart(2, "0")).join("");
  }
  // POST /take?day=YYYY-MM-DD&cap=N&block=<network>&blockcap=M -> {ok, why}: counts one store if today is under both
  // limits. A Durable Object handles one request's storage calls at a time (input gates), so the read and the write
  // can't interleave with another upload.
  async fetch(request) {
    const u = new URL(request.url);
    if (u.pathname === "/deleted") return this.deleted(request, u);
    const day = u.searchParams.get("day") || "", cap = parseInt(u.searchParams.get("cap"), 10) || 0;
    const block = u.searchParams.get("block") || "x", blockcap = parseInt(u.searchParams.get("blockcap"), 10) || 0;
    const blocks = await this.blockCounts(day), bid = await this.blockId(blocks, block);
    const b = blocks.n[bid] || 0;
    if (b >= blockcap) return Response.json({ ok: false, why: "block" });
    const cur = (await this.storage.get("count")) || { day: "", n: 0 };
    const n = cur.day === day ? cur.n : 0;
    if (n >= cap) return Response.json({ ok: false, why: "day" });
    blocks.n[bid] = b + 1;
    await this.storage.put({ count: { day, n: n + 1 }, blocks });
    await this.storage.setAlarm(Date.parse(day + "T00:00:00Z") + 86400000);  // the next midnight UTC
    return Response.json({ ok: true });
  }
  // Cooks deleted today and yesterday (ids only; the deleted list is public anyway). POST ?day&id adds one, GET ?day
  // lists them. Kept here rather than by rewriting the KV snapshot, because a Durable Object handles one request at
  // a time: two deletions at once can't overwrite each other. /v1/released leaves these out of the day's snapshot.
  async deleted(request, u) {
    const day = u.searchParams.get("day") || "";
    await this.dropOldBlocks(day);
    const prev = new Date(Date.parse(day + "T00:00:00Z") - 86400000).toISOString().slice(0, 10);
    const cur = (await this.storage.get("deleted")) || {};
    const keep = { [day]: cur[day] || [], [prev]: cur[prev] || [] };
    if (request.method === "POST") {
      const id = u.searchParams.get("id") || "";
      if (!/^[0-9a-f]{32}$/.test(id)) return Response.json({ ok: false }, { status: 400 });
      if (!keep[day].includes(id)) keep[day].push(id);
      await this.storage.put("deleted", keep);
      return Response.json({ ok: true });
    }
    return Response.json({ ids: [...new Set([...keep[prev], ...keep[day]])] });
  }
}

// The day's deletions from the DailyCap object: POST adds id, GET returns the ids. null when it can't be reached.
async function dayDeletions(env, now, id) {
  if (!env.CAP) return null;
  try {
    const stub = env.CAP.get(env.CAP.idFromName("global"));
    const q = new URLSearchParams({ day: today(now), ...(id ? { id } : {}) });
    const r = await stub.fetch(`https://cap.invalid/deleted?${q}`, { method: id ? "POST" : "GET" });
    if (!r.ok) return null;
    return await r.json();
  } catch {
    return null;
  }
}

// "ok", "block" (this network's allowance is used up) or "day" (the service's; also when the counter can't be reached:
// it fails closed).
async function takeDaily(env, block) {
  if (!env.CAP) return "day";
  try {
    const stub = env.CAP.get(env.CAP.idFromName("global"));
    const day = new Date().toISOString().slice(0, 10);
    const q = new URLSearchParams({ day, cap: DAILY_CAP, block, blockcap: BLOCK_DAILY });
    const r = await stub.fetch(`https://cap.invalid/take?${q}`, { method: "POST" });
    if (!r.ok) return "day";
    const j = await r.json();
    return j.ok === true ? "ok" : (j.why === "block" ? "block" : "day");
  } catch {
    return "day";
  }
}

// The rate limiter's key for an address: IPv4 whole, IPv6 by its /64 (one home or phone usually gets a whole /64, so
// keying on the full address would give it 2^64 separate allowances). Used only as the limiter's key, never stored.
export function clientKey(ip) {
  ip = String(ip || "").trim().toLowerCase().replace(/%.*$/, "");
  if (!ip) return "x";
  const v4 = ip.match(/^(?:::ffff:)?(\d{1,3}(?:\.\d{1,3}){3})$/);
  if (v4) return v4[1];
  if (!ip.includes(":")) return "x";
  let [head, tail] = ip.includes("::") ? ip.split("::") : [ip, null];
  const h = head ? head.split(":") : [];
  const t = tail ? tail.split(":") : [];
  if (t.length && t[t.length - 1].includes(".")) t.splice(t.length - 1, 1, "0", "0");  // embedded IPv4 tail
  const full = tail === null ? h : [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill("0"), ...t];
  return full.slice(0, 4).map(x => (parseInt(x, 16) || 0).toString(16)).join(":") + "::/64";
}

// The network an address belongs to, for the daily per-network allowance: IPv4 by its /24, IPv6 by its /48.
export function blockKey(ip) {
  const k = clientKey(ip);
  if (k === "x") return "x";
  if (k.endsWith("::/64")) return k.split(":").slice(0, 3).join(":") + "::/48";
  return k.split(".").slice(0, 3).join(".") + ".0/24";
}

// The public page's one inline script, allowed by its hash (no 'unsafe-inline' for scripts).
let pageCsp = null;
async function csp() {
  if (pageCsp) return pageCsp;
  const m = SITE.match(/<script>([\s\S]*?)<\/script>/);
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(m ? m[1] : ""));
  const b64 = btoa(String.fromCharCode(...new Uint8Array(d)));
  pageCsp = `default-src 'none'; style-src 'unsafe-inline'; script-src 'sha256-${b64}'; connect-src https://raw.githubusercontent.com; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`;
  return pageCsp;
}

async function limited(rl, key) {
  // Cloudflare's rate limiter: counted at the edge, nothing stored here. Without it the Worker refuses (fails closed).
  if (!rl) return true;
  try {
    const { success } = await rl.limit({ key });
    return !success;
  } catch {
    return true;
  }
}

// Upload bodies are tiny (one banded record): refuse a declared length over the limit before reading anything, and
// stop reading (cancelling the stream) as soon as more than that has arrived, so a large body is never held in full.
const MAX_BODY = 4096;
async function readLimited(request, max) {
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > max) return null;
  if (!request.body) return "";
  const reader = request.body.getReader(), chunks = [];
  let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    n += value.byteLength;
    if (n > max) { try { await reader.cancel(); } catch { /* already closed */ } return null; }
    chunks.push(value);
  }
  const all = new Uint8Array(n);
  let o = 0;
  for (const c of chunks) { all.set(c, o); o += c.byteLength; }
  return new TextDecoder().decode(all);
}

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store", "x-content-type-options": "nosniff" } });

// The end of the current UTC day (seconds), and the day's date: expiries and snapshots are counted in whole days, so
// nothing stored records a time of day.
const dayEnd = now => (Math.floor(now / DAY) + 1) * DAY;
const today = now => new Date(now * 1000).toISOString().slice(0, 10);

async function listAll(kv, prefix) {
  const out = [];
  let cursor;
  do {
    const page = await kv.list({ prefix, cursor });
    out.push(...page.keys);
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);
  return out;
}

function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const now = Math.floor(Date.now() / 1000);
    try {
      // The public page for people (browsers); the short JSON description for anything else.
      if ((url.pathname === "/" || url.pathname === "/index.html") && request.method === "GET") {
        if ((request.headers.get("accept") || "").includes("text/html"))
          return new Response(SITE, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=3600",
            "content-security-policy": await csp(), "x-content-type-options": "nosniff", "referrer-policy": "no-referrer" } });
        return json({ what: "Open Pitmaster: anonymous, opt-in shared smoker cooks", page: url.origin + "/", privacy: "https://github.com/Legal-Copy7045/open-pitmaster/blob/main/PRIVACY.md" });
      }

      if (url.pathname === "/v1/cooks" && request.method === "POST") {
        // JSON only: a cross-site form or no-cors fetch from some web page can't send this type without a CORS
        // preflight, which this Worker never answers, so other sites can't make their visitors upload.
        if (!/^application\/json\b/i.test(request.headers.get("content-type") || "")) return json({ error: "send application/json" }, 415);
        // Two limits per address (IPv4) or IPv6 /64: RL (10 a minute) for any upload, before the body is read, and
        // RL_UPLOAD (1 a minute) for one that would be stored; plus the daily cap for the whole service.
        if (!env.RL || !env.RL_UPLOAD || !env.CAP) return json({ error: "uploads are paused" }, 503);
        const who = clientKey(request.headers.get("cf-connecting-ip"));
        if (await limited(env.RL, "up:" + who)) return json({ error: "too many uploads, try later" }, 429);
        const text = await readLimited(request, MAX_BODY);
        if (text === null) return json({ error: "too large" }, 413);
        let body;
        try { body = JSON.parse(text); } catch { return json({ error: "invalid JSON" }, 400); }
        const rec = body && body.record, kh = body && body.key_hash;
        const err = validate(rec) || (typeof kh === "string" && /^[0-9a-f]{64}$/.test(kh) ? null : "bad key_hash");
        if (err) return json({ error: err }, 400);
        if (body.test === true) return json({ ok: true, test: true }, 202);  // checks the path end to end, stores nothing
        if (await env.COOKS.get("k:" + rec.id) !== null || await env.COOKS.get("d:" + rec.id) !== null)
          return json({ error: "already received" }, 409);
        if (await limited(env.RL_UPLOAD, who)) return json({ error: "too many uploads, try later" }, 429);
        const taken = await takeDaily(env, blockKey(request.headers.get("cf-connecting-ip")));
        if (taken === "block") return json({ error: "too many uploads from your network today, try tomorrow" }, 429);
        if (taken !== "ok") return json({ error: "too many uploads today, try tomorrow" }, 503);
        // Exactly the published fields, numbers snapped to their steps; kept until 30 days after the end of today.
        await env.COOKS.put("c:" + rec.id, "", { metadata: { r: cleanRecord(rec) }, expiration: dayEnd(now) + 30 * DAY });
        // The key's hash is kept for as long as the cook can be in the dataset (no expiry), so its owner can always
        // remove it; it goes when the cook is deleted.
        await env.COOKS.put("k:" + rec.id, kh);
        return json({ ok: true }, 201);
      }

      const del = url.pathname.match(/^\/v1\/cooks\/([0-9a-f]{32})$/);
      if (del && request.method === "DELETE") {
        if (await limited(env.RL, "del:" + clientKey(request.headers.get("cf-connecting-ip")))) return json({ error: "too many requests, try later" }, 429);
        const id = del[1], key = request.headers.get("x-delete-key") || "";
        const stored = await env.COOKS.get("k:" + id);
        if (stored === null) {
          // Already deleted (the deleted list is public anyway): make sure today's snapshot leaves it out (a retry
          // after a failure below), then done. Otherwise it was never stored.
          if (await env.COOKS.get("d:" + id) !== null) {
            if (!(await dayDeletions(env, now, id))) return json({ error: "try again" }, 503);
            return json({ ok: true, deleted: id, already: true });
          }
          return json({ error: "not found" }, 404);
        }
        if (stored !== await sha256hex(key)) return json({ error: "wrong key" }, 403);
        await env.COOKS.delete("c:" + id);
        await env.COOKS.delete("k:" + id);
        await env.COOKS.put("d:" + id, "");  // no expiry: the id can never be uploaded again
        // Leave the cook out of today's snapshot too, so it isn't served (or built into data/) after its deletion. If
        // that can't be recorded, say so: the client retries, and the retry takes the "already deleted" path above.
        if (!(await dayDeletions(env, now, id))) return json({ error: "deleted; try again to finish" }, 503);
        return json({ ok: true, deleted: id });
      }

      // One snapshot per UTC day, not a live list: polling it can't tell when a cook arrived (only the day, as the
      // privacy policy says), and the store is listed at most once a day however often it's asked. If the snapshot
      // can't be saved, nothing is served (a live list must never go out).
      if (url.pathname === "/v1/released" && request.method === "GET") {
        const sk = "s:released:" + today(now);
        // Today's and yesterday's deletions, left out of whatever is served (fails closed: nothing is served without them).
        const del = await dayDeletions(env, now);
        if (!del) return json({ error: "try later" }, 503);
        const gone = new Set(del.ids);
        const serve = s => {
          const o = JSON.parse(s);
          o.records = o.records.filter(r => !gone.has(r.id));
          o.deleted = [...new Set([...o.deleted, ...gone])];
          return new Response(JSON.stringify(o), { headers: { "content-type": "application/json", "cache-control": "no-store" } });
        };
        const snap = await env.COOKS.get(sk);
        if (snap !== null) return serve(snap);
        if (await limited(env.RL, "rel:" + clientKey(request.headers.get("cf-connecting-ip")))) return json({ error: "too many requests, try later" }, 429);
        const cooks = await listAll(env.COOKS, "c:");
        const records = shuffle(cooks.filter(k => k.metadata && k.metadata.r).map(k => k.metadata.r));
        const deleted = (await listAll(env.COOKS, "d:")).map(k => k.name.slice(2));
        const body = JSON.stringify({ records, deleted });
        try { await env.COOKS.put(sk, body, { expiration: dayEnd(now) + DAY }); } catch { return json({ error: "try later" }, 503); }
        return serve(body);
      }

      return json({ error: "not found" }, 404);
    } catch (e) {
      return json({ error: "server error" }, 500);  // no details: nothing about the request is echoed or logged
    }
  },
};
