import Redis from "ioredis";
import { positiveInteger } from "./env";

export const URL_CACHE_TTL_SECONDS = 60 * 60;

export function urlCacheKey(code: string): string {
  return `short:${code}`;
}

const globalForRedis = globalThis as typeof globalThis & {
  shortlyRedis?: Redis;
};

function createRedis() {
  const client = new Redis(process.env.REDIS_URL ?? "redis://redis:6379", {
    lazyConnect: true,
    connectTimeout: positiveInteger("REDIS_CONNECT_TIMEOUT_MS", 5_000),
    commandTimeout: positiveInteger("REDIS_COMMAND_TIMEOUT_MS", 2_000),
  });

  client.on("error", (error) => {
    console.error("Redis connection error", error);
  });

  return client;
}

export function getRedis() {
  return (globalForRedis.shortlyRedis ??= createRedis());
}
