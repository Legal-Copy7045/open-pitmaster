// node --test sharing/worker/test  (no Cloudflare needed: KV is faked in memory)
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import worker, { validate, clientKey, blockKey, snap, DailyCap, DAILY_CAP, BLOCK_DAILY } from "../src/index.js";

const EX = JSON.parse(readFileSync(new URL("../../format/examples.json", import.meta.url)));

function fakeKV() {
  const m = new Map();
  return {
    m,
    async get(k) { return m.has(k) ? m.get(k).v : null; },
    async put(k, v, o = {}) { m.set(k, { v, meta: o.metadata }); },
    async delete(k) { m.delete(k); },
    async list({ prefix }) {
      return { keys: [...m.entries()].filter(([k]) => k.startsWith(prefix)).map(([name, e]) => ({ name, metadata: e.meta })), list_complete: true };
    },
  };
}
const req = (method, path, body, headers = {}) =>
  new Request("https://share.example" + path, { method, body: body === undefined ? undefined : JSON.stringify(body),
    headers: { "content-type": "application/json", ...headers } });
const RL = { limit: async () => ({ success: true }) };
// The DailyCap Durable Object, run for real over an in-memory storage (one instance: the global counter). Requests
// are handled one at a time, as a Durable Object's input gates do while it waits on its storage.
function fakeCap() {
  const store = new Map();
  const tick = () => new Promise(r => setTimeout(r, 0));  // storage calls really are asynchronous
  const obj = new DailyCap({ storage: { async get(k) { await tick(); return store.get(k); }, async put(k, v) { await tick(); if (typeof k === "object") for (const [a, b] of Object.entries(k)) store.set(a, structuredClone(b)); else store.set(k, structuredClone(v)); },
    async delete(k) { await tick(); store.delete(k); }, async setAlarm(ms) { store.alarm = ms; } } });
  let gate = Promise.resolve();
  return {
    store,
    idFromName: name => ({ name }),
    get: id => ({
      fetch: (u, init) => {
        assert.equal(id.name, "global");
        const run = gate.then(() => obj.fetch(new Request(u, init)));
        gate = run.catch(() => {});
        return run;
      },
    }),
  };
}
const envOK = (extra = {}) => ({ COOKS: fakeKV(), RL, RL_UPLOAD: RL, CAP: fakeCap(), ...extra });
const rec32 = i => ({ ...EX.valid[0], id: i.toString(16).padStart(32, "0") });
const sha = s => createHash("sha256").update(s).digest("hex");

test("validate accepts the examples and refuses anything identifying or too precise", () => {
  for (const r of EX.valid) assert.equal(validate(r), null);
  for (const [change, why] of EX.invalid) assert.match(validate({ ...EX.valid[0], ...change }) || "", new RegExp(why));
});

test("upload, released, deleted", async () => {
  const env = envOK();
  const rec = EX.valid[0], key = "secret-delete-key";
  let r = await worker.fetch(req("POST", "/v1/cooks", { record: rec, key_hash: sha(key), test: true }), env);
  assert.equal(r.status, 202);
  assert.equal(env.COOKS.m.size, 0, "test uploads store nothing");
  r = await worker.fetch(req("POST", "/v1/cooks", { record: rec, key_hash: sha(key) }), env);
  assert.equal(r.status, 201);
  // Stored: the record only (no IP, no time received), plus the key's hash.
  const c = env.COOKS.m.get("c:" + rec.id);
  assert.deepEqual(Object.keys(c.meta), ["r"]);
  assert.equal(env.COOKS.m.get("k:" + rec.id).v, sha(key));
  let rel = await (await worker.fetch(req("GET", "/v1/released"), env)).json();
  assert.deepEqual(rel.records, [rec]);
  // Same id again: refused.
  assert.equal((await worker.fetch(req("POST", "/v1/cooks", { record: rec, key_hash: sha(key) }), env)).status, 409);
  // Deletion needs the key.
  assert.equal((await worker.fetch(req("DELETE", "/v1/cooks/" + rec.id, undefined, { "x-delete-key": "wrong" }), env)).status, 403);
  assert.equal((await worker.fetch(req("DELETE", "/v1/cooks/" + rec.id, undefined, { "x-delete-key": key }), env)).status, 200);
  // Taken out of today's snapshot at once, and listed as deleted.
  rel = await (await worker.fetch(req("GET", "/v1/released"), env)).json();
  assert.deepEqual(rel.records, []);
  assert.deepEqual(rel.deleted, [rec.id]);
  // Deleting again (e.g. a retry whose reply was lost) is fine.
  const again = await worker.fetch(req("DELETE", "/v1/cooks/" + rec.id, undefined, { "x-delete-key": key }), env);
  assert.equal(again.status, 200);
  assert.equal((await again.json()).already, true);
  // Never stored: 404.
  assert.equal((await worker.fetch(req("DELETE", "/v1/cooks/" + "f".repeat(32), undefined, { "x-delete-key": key }), env)).status, 404);
  // A deleted id can't be re-uploaded.
  assert.equal((await worker.fetch(req("POST", "/v1/cooks", { record: rec, key_hash: sha(key) }), env)).status, 409);
});

test("refuses bad uploads", async () => {
  const env = envOK();
  assert.equal((await worker.fetch(req("POST", "/v1/cooks", { record: { ...EX.valid[0], note: "x" }, key_hash: sha("k") }), env)).status, 400);
  assert.equal((await worker.fetch(req("POST", "/v1/cooks", { record: EX.valid[0], key_hash: "short" }), env)).status, 400);
  assert.equal((await worker.fetch(new Request("https://share.example/v1/cooks", { method: "POST", body: "x".repeat(5000), headers: { "content-type": "application/json" } }), env)).status, 413);
  // Not JSON (a cross-site form or no-cors fetch): refused before anything is read.
  assert.equal((await worker.fetch(new Request("https://share.example/v1/cooks", { method: "POST", body: JSON.stringify({ record: EX.valid[0], key_hash: sha("k") }), headers: { "content-type": "text/plain" } }), env)).status, 415);
  // No rate limiter or daily counter configured: uploads are refused (fails closed).
  for (const missing of ["RL", "RL_UPLOAD", "CAP"])
    assert.equal((await worker.fetch(req("POST", "/v1/cooks", { record: EX.valid[0], key_hash: sha("k") }), envOK({ [missing]: undefined }))).status, 503);
  // The counter failing: refused too, nothing stored.
  const broken = envOK({ CAP: { idFromName: () => ({}), get: () => ({ fetch: async () => { throw new Error("down"); } }) } });
  assert.equal((await worker.fetch(req("POST", "/v1/cooks", { record: EX.valid[0], key_hash: sha("k") }), broken)).status, 503);
  assert.equal(broken.COOKS.m.size, 0);
  // Names that exist on every object aren't fields.
  for (const k of ["constructor", "toString", "hasOwnProperty"])
    assert.match(validate({ ...EX.valid[0], [k]: "my name and address" }) || "", /unexpected field/);
  assert.match(validate(JSON.parse(JSON.stringify(EX.valid[0]).replace("{", '{"__proto__":"x",'))) || "", /unexpected field/);
  assert.equal((await worker.fetch(req("GET", "/nope"), env)).status, 404);
  const no = { limit: async () => ({ success: false }) };
  for (const limited of [envOK({ RL: no }), envOK({ RL_UPLOAD: no })]) {
    assert.equal((await worker.fetch(req("POST", "/v1/cooks", { record: EX.valid[0], key_hash: sha("k") }), limited)).status, 429);
    assert.equal(limited.COOKS.m.size, 0);
  }
  // A test upload isn't held back by the store limit (it stores nothing).
  assert.equal((await worker.fetch(req("POST", "/v1/cooks", { record: EX.valid[0], key_hash: sha("k"), test: true }), envOK({ RL_UPLOAD: no }))).status, 202);
});

// Each upload from its own network (a separate IPv4 /24), so only the service-wide cap applies.
const net = i => ({ "cf-connecting-ip": `198.${18 + (i >> 8)}.${i & 255}.7` });

test("the daily cap is one count for the whole service, per UTC day, and fails closed", async () => {
  const env = envOK();
  for (let i = 0; i < DAILY_CAP; i++)
    assert.equal((await worker.fetch(req("POST", "/v1/cooks", { record: rec32(i + 1), key_hash: sha("k" + i) }, net(i)), env)).status, 201);
  const r = await worker.fetch(req("POST", "/v1/cooks", { record: rec32(DAILY_CAP + 1), key_hash: sha("k") }, net(400)), env);
  assert.equal(r.status, 503);
  assert.equal(env.COOKS.m.has("c:" + rec32(DAILY_CAP + 1).id), false);
  // A duplicate doesn't use up the allowance (409 before counting).
  assert.equal((await worker.fetch(req("POST", "/v1/cooks", { record: rec32(1), key_hash: sha("k0") }), env)).status, 409);
  // A new day starts again.
  const [entry] = env.CAP.store.values();
  assert.equal(entry.n, DAILY_CAP);
  env.CAP.store.set("count", { day: "2000-01-01", n: DAILY_CAP });
  assert.equal((await worker.fetch(req("POST", "/v1/cooks", { record: rec32(DAILY_CAP + 1), key_hash: sha("k") }, net(401)), env)).status, 201);
  assert.equal(env.CAP.store.get("count").n, 1);
});

test("concurrent uploads can't overshoot the cap", async () => {
  const env = envOK();
  env.CAP.store.set("count", { day: new Date().toISOString().slice(0, 10), n: DAILY_CAP - 3 });
  const rs = await Promise.all(Array.from({ length: 10 }, (_, i) =>
    worker.fetch(req("POST", "/v1/cooks", { record: rec32(500 + i), key_hash: sha("c" + i) }), env)));
  assert.equal(rs.filter(r => r.status === 201).length, 3);
  assert.equal(env.CAP.store.get("count").n, DAILY_CAP);
});

test("the deletion key's hash doesn't expire", async () => {
  const env = envOK();
  const puts = [];
  const put = env.COOKS.put;
  env.COOKS.put = async (k, v, o = {}) => { puts.push([k, o]); return put(k, v, o); };
  assert.equal((await worker.fetch(req("POST", "/v1/cooks", { record: EX.valid[0], key_hash: sha("k") }), env)).status, 201);
  const [, opts] = puts.find(([k]) => k.startsWith("k:"));
  assert.equal(opts.expiration, undefined);
  assert.equal(opts.expirationTtl, undefined);
});

test("rate limits count an IPv6 /64 as one sender, an IPv4 address whole", async () => {
  assert.equal(clientKey("203.0.113.7"), "203.0.113.7");
  assert.equal(clientKey("::ffff:203.0.113.7"), "203.0.113.7");
  assert.equal(clientKey("2001:db8:1:2:aaaa:bbbb:cccc:dddd"), "2001:db8:1:2::/64");
  assert.equal(clientKey("2001:0db8:0001:0002::1"), "2001:db8:1:2::/64");
  assert.equal(clientKey("2001:DB8:1:2::ffff"), "2001:db8:1:2::/64");
  assert.equal(clientKey("2001:db8::1"), "2001:db8:0:0::/64");
  assert.equal(clientKey("::1"), "0:0:0:0::/64");
  assert.equal(clientKey(""), "x");
  assert.equal(clientKey(null), "x");
  const keys = [];
  const env = envOK({ RL_UPLOAD: { limit: async ({ key }) => { keys.push(key); return { success: true }; } } });
  await worker.fetch(req("POST", "/v1/cooks", { record: rec32(1), key_hash: sha("a") }, { "cf-connecting-ip": "2001:db8:1:2::1" }), env);
  await worker.fetch(req("POST", "/v1/cooks", { record: rec32(2), key_hash: sha("b") }, { "cf-connecting-ip": "2001:db8:1:2:ffff::9" }), env);
  assert.deepEqual(keys, ["2001:db8:1:2::/64", "2001:db8:1:2::/64"]);
});

test("an oversized body is refused before it's read in full", async () => {
  const env = envOK();
  // A declared length over the limit: refused without reading.
  let r = await worker.fetch(new Request("https://share.example/v1/cooks", { method: "POST", body: "x".repeat(10),
    headers: { "content-type": "application/json", "content-length": "999999" } }), env);
  assert.equal(r.status, 413);
  // No declared length (a stream): stops once over the limit.
  let sent = 0;
  const stream = new ReadableStream({ pull(c) { if (sent > 20) { c.close(); return; } sent++; c.enqueue(new Uint8Array(1024)); } });
  r = await worker.fetch(new Request("https://share.example/v1/cooks", { method: "POST", body: stream, duplex: "half",
    headers: { "content-type": "application/json" } }), env);
  assert.equal(r.status, 413);
  assert.ok(sent < 10, `read ${sent} KB before refusing`);
});

test("the daily cap: one network can't use it all up and lock everyone else out", async () => {
  assert.equal(blockKey("203.0.113.7"), "203.0.113.0/24");
  assert.equal(blockKey("2001:db8:1:2::1"), "2001:db8:1::/48");
  assert.equal(blockKey(""), "x");
  const env = envOK();
  // Many /64s inside one IPv6 /48 (a rented server's usual allowance): only BLOCK_DAILY are stored.
  let stored = 0, last;
  for (let i = 0; i < BLOCK_DAILY + 5; i++) {
    last = await worker.fetch(req("POST", "/v1/cooks", { record: rec32(1000 + i), key_hash: sha("b" + i) },
      { "cf-connecting-ip": `2001:db8:0:${i.toString(16)}::1` }), env);
    if (last.status === 201) stored++;
  }
  assert.equal(stored, BLOCK_DAILY);
  assert.equal(last.status, 429);
  // Someone on another network still gets through.
  assert.equal((await worker.fetch(req("POST", "/v1/cooks", { record: rec32(2000), key_hash: sha("o") },
    { "cf-connecting-ip": "198.51.100.7" }), env)).status, 201);
  // Stored per network under a keyed hash for the day: never the address or the network itself.
  const blocks = env.CAP.store.get("blocks");
  assert.deepEqual(Object.keys(blocks).sort(), ["day", "key", "n"]);
  for (const k of Object.keys(blocks.n)) assert.match(k, /^[0-9a-f]{24}$/);
});

test("the per-network count survives the counter being unloaded, and is wiped with the day", async () => {
  const store = new Map();
  const storage = { async get(k) { return store.get(k); }, async put(k, v) {
    if (typeof k === "object") for (const [a, b] of Object.entries(k)) store.set(a, structuredClone(b)); else store.set(k, structuredClone(v)); },
    async delete(k) { store.delete(k); }, async setAlarm(ms) { store.alarm = ms; } };
  const take = (obj, day, block) => obj.fetch(new Request(`https://cap.invalid/take?day=${day}&cap=150&block=${block}&blockcap=${BLOCK_DAILY}`, { method: "POST" })).then(r => r.json());
  let obj = new DailyCap({ storage });
  for (let i = 0; i < BLOCK_DAILY; i++) assert.equal((await take(obj, "2026-11-30", "203.0.113.0/24")).ok, true);
  obj = new DailyCap({ storage });  // unloaded and started again
  assert.deepEqual(await take(obj, "2026-11-30", "203.0.113.0/24"), { ok: false, why: "block" });
  assert.equal((await take(obj, "2026-11-30", "198.51.100.0/24")).ok, true);
  const day1 = store.get("blocks");
  // The next day: a new key and no counts from before.
  assert.equal((await take(obj, "2026-12-01", "203.0.113.0/24")).ok, true);
  const day2 = store.get("blocks");
  assert.notEqual(day2.key, day1.key);
  assert.equal(Object.keys(day2.n).length, 1);
  // Midnight comes with no upload after it: the alarm (set for the next midnight UTC) deletes key and counts.
  assert.equal(store.alarm, Date.parse("2026-12-02T00:00:00Z"));
  await obj.alarm();  // "now" is later than 2026-12-01
  assert.equal(store.has("blocks"), false);
  // A deletion request on a later day also clears a day's counts left behind.
  assert.equal((await take(obj, "2026-11-30", "203.0.113.0/24")).ok, true);
  await obj.fetch(new Request("https://cap.invalid/deleted?day=2026-12-03", { method: "GET" }));
  assert.equal(store.has("blocks"), false);
});

test("numbers are stored exactly on their steps: no hidden extra digits", async () => {
  assert.equal(snap(8.5000004, 0.5), 8.5);
  assert.equal(snap(3.1000000000000005, 0.1), 3.1);
  assert.equal(snap(250.0000009, 5), 250);
  assert.equal(snap(-0.0000001, 5), 0);
  assert.equal(Object.is(snap(-0.0000001, 5), -0), false);
  const env = envOK();
  const sneaky = { ...EX.valid[0], weight_lb: 8.5000004, stall_h: 3.1000004, pit_f: 250.0000009, target_f: 203.0000009,
    total_h: 11.6000007, outside_f: 35.0000009 };
  assert.equal((await worker.fetch(req("POST", "/v1/cooks", { record: sneaky, key_hash: sha("s") }), env)).status, 201);
  assert.deepEqual(env.COOKS.m.get("c:" + sneaky.id).meta.r, EX.valid[0]);
  const rel = await (await worker.fetch(req("GET", "/v1/released"), env)).json();
  assert.equal(JSON.stringify(rel.records[0]), JSON.stringify(EX.valid[0]));
});

test("nothing stored records the time of day: expiries are whole days, the deleted marker never expires", async () => {
  const env = envOK();
  const puts = [];
  const put = env.COOKS.put;
  env.COOKS.put = async (k, v, o = {}) => { puts.push([k, o]); return put(k, v, o); };
  assert.equal((await worker.fetch(req("POST", "/v1/cooks", { record: EX.valid[0], key_hash: sha("k") }), env)).status, 201);
  const [, c] = puts.find(([k]) => k.startsWith("c:"));
  assert.equal(c.expiration % 86400, 0, "a cook's expiry is a day boundary");
  assert.equal(c.expirationTtl, undefined);
  await worker.fetch(req("GET", "/v1/released"), env);
  const [, s] = puts.find(([k]) => k.startsWith("s:released:"));
  assert.equal(s.expiration % 86400, 0);
  assert.equal((await worker.fetch(req("DELETE", "/v1/cooks/" + EX.valid[0].id, undefined, { "x-delete-key": "k" }), env)).status, 200);
  const [, d] = puts.find(([k]) => k.startsWith("d:"));
  assert.equal(d.expiration, undefined);
  assert.equal(d.expirationTtl, undefined);
});

test("the snapshot: one per UTC day, a deleted cook leaves it at once, and no live list if it can't be saved", async () => {
  const env = envOK();
  const a = rec32(1), b = rec32(2);
  for (const [r, k] of [[a, "ka"], [b, "kb"]])
    assert.equal((await worker.fetch(req("POST", "/v1/cooks", { record: r, key_hash: sha(k) }), env)).status, 201);
  const first = await (await worker.fetch(req("GET", "/v1/released"), env)).json();
  assert.equal(first.records.length, 2);
  const day = new Date().toISOString().slice(0, 10);
  assert.ok(env.COOKS.m.has("s:released:" + day));
  // Arrivals after the snapshot don't show until the next day.
  assert.equal((await worker.fetch(req("POST", "/v1/cooks", { record: rec32(3), key_hash: sha("kc") }), env)).status, 201);
  assert.equal((await (await worker.fetch(req("GET", "/v1/released"), env)).json()).records.length, 2);
  // A deletion does show at once.
  assert.equal((await worker.fetch(req("DELETE", "/v1/cooks/" + a.id, undefined, { "x-delete-key": "ka" }), env)).status, 200);
  const after = await (await worker.fetch(req("GET", "/v1/released"), env)).json();
  assert.deepEqual(after.records.map(r => r.id), [b.id]);
  assert.deepEqual(after.deleted, [a.id]);
  // The snapshot can't be saved: refused, not served live.
  const env2 = envOK();
  const put = env2.COOKS.put;
  env2.COOKS.put = async (k, v, o) => { if (k.startsWith("s:")) throw new Error("quota"); return put(k, v, o); };
  assert.equal((await worker.fetch(req("GET", "/v1/released"), env2)).status, 503);
});

test("deletions at the same moment all leave the snapshot (none overwrites another)", async () => {
  const env = envOK();
  const recs = [1, 2, 3, 4].map(i => rec32(300 + i));
  for (const r of recs)
    assert.equal((await worker.fetch(req("POST", "/v1/cooks", { record: r, key_hash: sha("k" + r.id) }), env)).status, 201);
  assert.equal((await (await worker.fetch(req("GET", "/v1/released"), env)).json()).records.length, 4);
  const rs = await Promise.all(recs.slice(0, 3).map(r =>
    worker.fetch(req("DELETE", "/v1/cooks/" + r.id, undefined, { "x-delete-key": "k" + r.id }), env)));
  assert.deepEqual(rs.map(r => r.status), [200, 200, 200]);
  const rel = await (await worker.fetch(req("GET", "/v1/released"), env)).json();
  assert.deepEqual(rel.records.map(r => r.id), [recs[3].id]);
  assert.deepEqual(rel.deleted.sort(), recs.slice(0, 3).map(r => r.id).sort());
  // The day's deletion list can't be reached: nothing is served rather than a stale snapshot.
  const down = envOK({ CAP: { idFromName: () => ({}), get: () => ({ fetch: async () => { throw new Error("down"); } }) } });
  assert.equal((await worker.fetch(req("GET", "/v1/released"), down)).status, 503);
});
