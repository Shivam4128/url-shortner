import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { once } from "node:events";
import { test } from "node:test";
import { createBloomFilter } from "../.test-build/bloom-filter.js";
import { getPostgres } from "../.test-build/db.js";
import { getRedis, urlCacheKey } from "../.test-build/redis.js";
import { createShortCode } from "../.test-build/short-code.js";
import { handleShorten } from "../.test-build/shorten-handler.js";
import { shortCodeMightExist } from "../.test-build/url-bloom.js";

const enabled = Boolean(process.env.TEST_REDIS_URL && process.env.TEST_DATABASE_URL);
const options = { skip: !enabled, timeout: 10_000 };
if (enabled) {
  process.env.REDIS_URL = process.env.TEST_REDIS_URL;
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
  process.env.NEXT_PUBLIC_APP_URL = "https://short.example/";
}

function request(url) {
  return new Request("http://localhost/api/shorten", { method: "POST", body: JSON.stringify({ url }) });
}

test("Redis Lua reads are non-mutating, and a real Lua error propagates", options, async () => {
  const id = randomUUID();
  const namespace = createHash("sha256").update(id).digest("hex");
  const bitmapKey = `bloom:bits:${namespace}`;
  const redis = getRedis();
  try {
    const filter = await createBloomFilter({ k: 7, m: 100_000, n: 10_000, id });
    assert.equal(await filter.mightContain("new"), false);
    assert.equal(await redis.exists(bitmapKey), 0);
    assert.equal(await filter.check("new"), false);
    assert.equal(await filter.mightContain("new"), true);
    assert.equal(await filter.check("new"), true);
    await redis.lpush(bitmapKey + ":wrongtype", "invalid");
    await redis.rename(bitmapKey + ":wrongtype", bitmapKey);
    await assert.rejects(filter.mightContain("new"), /WRONGTYPE/);
    await assert.rejects(filter.check("new"), /WRONGTYPE/);
  } finally {
    await redis.del(bitmapKey, `bloom:config:${namespace}`);
  }
});

test("creation returns the normalized URL and populates PostgreSQL, Bloom and cache", options, async () => {
  const path = randomUUID();
  const url = `https://example.com/${path}`;
  const response = await handleShorten(request(`HTTPS://EXAMPLE.COM:443/${path}`));
  const shortCode = createShortCode(url, 0);
  assert.equal(response.status, 201);
  assert.deepEqual(await response.json(), { shortCode, shortUrl: `https://short.example/${shortCode}`, originalUrl: url });
  const { rows } = await getPostgres().execute("SELECT long_url, created_at FROM urls WHERE short_url = $1", [shortCode]);
  assert.equal(rows[0].long_url, url);
  assert.ok(rows[0].created_at instanceof Date);
  assert.equal(await shortCodeMightExist(shortCode), true);
  assert.equal(await getRedis().get(urlCacheKey(shortCode)), url);
  const ttl = await getRedis().ttl(urlCacheKey(shortCode));
  assert.ok(ttl > 3500 && ttl <= 3600);
});

test("two independent processes miss in Lua and PostgreSQL resolves the race", options, async (t) => {
  const url = `https://example.com/${randomUUID()}`;
  const workers = Array.from({ length: 2 }, () => fork(new URL("./race-worker.mjs", import.meta.url), [url]));
  t.after(() => { for (const worker of workers) if (worker.exitCode === null) worker.kill(); });

  const messages = () => Promise.all(workers.map(async (worker) => (await once(worker, "message"))[0]));
  assert.deepEqual(await messages(), [{ firstRead: 0 }, { firstRead: 0 }]);
  const created = messages();
  for (const worker of workers) worker.send("insert");
  const results = await created;
  assert.deepEqual(results.map(({ status }) => status), [201, 201]);
  assert.deepEqual(results.map(({ collisions }) => collisions).sort(), [0, 1]);
  const codes = [createShortCode(url, 0), createShortCode(url, 1)].sort();
  assert.deepEqual(results.map(({ body }) => body.shortCode).sort(), codes);
  const { rows } = await getPostgres().execute("SELECT short_url FROM urls WHERE long_url = $1 ORDER BY short_url", [url]);
  assert.deepEqual(rows.map(({ short_url }) => short_url), codes);
  const observed = messages();
  for (const worker of workers) worker.send(codes);
  assert.deepEqual(await observed, [{ membership: [true, true] }, { membership: [true, true] }]);
});

test("HTTP creation and redirects work for codes missing from the Bloom filter", {
  ...options,
  skip: !enabled || !process.env.TEST_APP_URL,
}, async () => {
  const appUrl = process.env.TEST_APP_URL;
  const url = `https://example.com/${randomUUID()}`;
  const response = await fetch(new URL("/api/shorten", appUrl), { method: "POST", body: JSON.stringify({ url }) });
  assert.equal(response.status, 201);
  const shortCode = createShortCode(url, 0);
  assert.match(shortCode, /^[0-9a-f]{7}$/);
  assert.deepEqual(await response.json(), { shortCode, shortUrl: new URL(shortCode, appUrl).href, originalUrl: url });

  const legacyCode = randomUUID().slice(0, 6);
  await getPostgres().execute("INSERT INTO urls (id, short_url, long_url) VALUES ($1, $2, $3)", [randomUUID(), legacyCode, url]);
  assert.equal(await shortCodeMightExist(legacyCode), false);
  await getRedis().set(urlCacheKey(legacyCode), "javascript:void(0)", "EX", 60);
  const redirect = await fetch(new URL(legacyCode, appUrl), { redirect: "manual" });
  assert.equal(redirect.status, 303);
  assert.equal(redirect.headers.get("location"), url);

  const fullDigest = createHash("sha1").update(`${url}:0`).digest("hex");
  await getPostgres().execute("INSERT INTO urls (id, short_url, long_url) VALUES ($1, $2, $3)", [randomUUID(), fullDigest, url]);
  const existing = await fetch(new URL(fullDigest, appUrl), { redirect: "manual" });
  assert.equal(existing.status, 303);
  assert.equal(existing.headers.get("location"), url);
});

test.after(() => { if (enabled) getRedis().disconnect(); });
