import { randomUUID } from "node:crypto";
import { getPostgres } from "./db";
import { getRedis, urlCacheKey, URL_CACHE_TTL_SECONDS } from "./redis";
import { createShortCode } from "./short-code";
import { recordShortCode, shortCodeMightExist } from "./url-bloom";

const MAX_ATTEMPTS = 10;

export class ShortCodeExhaustedError extends Error {}

const defaults = {
  shortCodeMightExist,
  recordShortCode,
  async exists(code: string): Promise<boolean> {
    const { rows } = await getPostgres().execute(
      "SELECT 1 FROM urls WHERE short_url = $1",
      [code],
    );
    return rows.length > 0;
  },
  async insert(code: string, url: string): Promise<void> {
    await getPostgres().execute(
      "INSERT INTO urls (id, short_url, long_url) VALUES ($1, $2, $3)",
      [randomUUID(), code, url],
    );
  },
  async cache(code: string, url: string): Promise<void> {
    await getRedis().set(urlCacheKey(code), url, "EX", URL_CACHE_TTL_SECONDS);
  },
};

function isShortCodeCollision(error: unknown): boolean {
  return typeof error === "object" && error !== null
    && "code" in error && error.code === "23505"
    && "constraint" in error && error.constraint === "urls_short_url_key";
}

export async function createUrl(originalUrl: string, dependencies = defaults): Promise<string> {
  for (let retryCounter = 0; retryCounter < MAX_ATTEMPTS; retryCounter += 1) {
    const shortCode = createShortCode(originalUrl, retryCounter);
    const mightExist = await dependencies.shortCodeMightExist(shortCode).catch(() => {
      console.error("Could not check URL Bloom filter. Continuing with PostgreSQL uniqueness.");
      return null;
    });
    if (mightExist === true && await dependencies.exists(shortCode)) continue;

    try {
      // A standalone INSERT commits before PostgreSQL returns success.
      await dependencies.insert(shortCode, originalUrl);
    } catch (error) {
      if (isShortCodeCollision(error)) continue;
      throw error;
    }

    try {
      await dependencies.recordShortCode(shortCode);
    } catch {
      console.error("Could not update URL Bloom filter after PostgreSQL committed.");
      return shortCode;
    }

    await dependencies.cache(shortCode, originalUrl).catch(() => {
      console.error("Could not cache URL in Redis after PostgreSQL committed.");
    });
    return shortCode;
  }

  throw new ShortCodeExhaustedError("Could not allocate a short code after 10 attempts");
}
