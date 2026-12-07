import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { createUrl, ShortCodeExhaustedError } from "../.test-build/create-url.js";
import { handleShorten } from "../.test-build/shorten-handler.js";
import { createShortCode } from "../.test-build/short-code.js";

const url = "https://example.com/products/123";
const first = createShortCode(url, 0);
const second = createShortCode(url, 1);
const collision = { code: "23505", constraint: "urls_short_url_key" };

function dependencies(overrides = {}) {
  return {
    shortCodeMightExist: async () => false,
    exists: async () => assert.fail("Unexpected existence lookup"),
    insert: async () => {},
    recordShortCode: async () => {},
    cache: async () => {},
    ...overrides,
  };
}

test("short codes use the first seven SHA-1 hex digits with deterministic retries", () => {
  assert.match(first, /^[0-9a-f]{7}$/);
  assert.equal(first, createHash("sha1").update(`${url}:0`).digest("hex").slice(0, 7));
  assert.equal(createShortCode(url, 0), first);
  assert.notEqual(second, first);
});

test("a Bloom miss skips the lookup, and Redis writes follow the insert", async () => {
  const calls = [];
  assert.equal(await createUrl(url, dependencies({
    shortCodeMightExist: async (code) => { calls.push(["check", code]); return false; },
    insert: async (code, target) => { calls.push(["insert", code, target]); },
    recordShortCode: async (code) => { calls.push(["record", code]); },
    cache: async (code, target) => { calls.push(["cache", code, target]); },
  })), first);
  assert.deepEqual(calls, [["check", first], ["insert", first, url], ["record", first], ["cache", first, url]]);
});

test("Bloom positives retry existing codes and insert after a false positive", async () => {
  const lookups = [];
  assert.equal(await createUrl(url, dependencies({
    shortCodeMightExist: async () => true,
    exists: async (code) => { lookups.push(code); return code === first; },
    insert: async (code) => assert.equal(code, second),
  })), second);
  assert.deepEqual(lookups, [first, second]);
});

test("only the short URL unique constraint triggers retries, capped at ten", async () => {
  const attempts = [];
  await assert.rejects(createUrl(url, dependencies({
    insert: async (code) => { attempts.push(code); throw collision; },
    recordShortCode: async () => assert.fail("The insert failed"),
  })), ShortCodeExhaustedError);
  assert.deepEqual(attempts, Array.from({ length: 10 }, (_, i) => createShortCode(url, i)));

  for (const error of [new Error("Database offline"), { code: "23505", constraint: "urls_pkey" }]) {
    await assert.rejects(createUrl(url, dependencies({
      insert: async (code) => { assert.equal(code, first); throw error; },
      recordShortCode: async () => assert.fail("The insert failed"),
    })), (actual) => actual === error);
  }
});

test("Redis read, Bloom update and cache failures preserve successful inserts", async () => {
  const broken = async () => { throw new Error("Redis failure"); };
  assert.equal(await createUrl(url, dependencies({
    shortCodeMightExist: broken,
    recordShortCode: broken,
    cache: async () => assert.fail("Cache writes follow successful Bloom updates"),
  })), first);
  assert.equal(await createUrl(url, dependencies({ cache: broken })), first);
});

test("invalid payloads and unsafe destinations are rejected before storage", async () => {
  const invalid = ["{", "null", "{}", ...[123, "example.com", "/local", "ftp://example.com",
    "javascript:void(0)", "https://name:secret@example.com", "https:///example.com",
    "https://exam\tple.com", `https://example.com/${"a".repeat(8192)}`].map((url) => JSON.stringify({ url }))];
  for (const body of invalid) {
    const response = await handleShorten(new Request("http://localhost/api/shorten", { method: "POST", body }));
    assert.equal(response.status, 400);
  }
});

test("the request limit applies to a streamed body without Content-Length", async () => {
  const body = new ReadableStream({
    start(controller) {
      controller.enqueue(new Uint8Array(8192));
      controller.enqueue(new Uint8Array(8193));
      controller.close();
    },
  });
  const request = new Request("http://localhost/api/shorten", { method: "POST", body, duplex: "half" });
  assert.equal((await handleShorten(request)).status, 413);
});
