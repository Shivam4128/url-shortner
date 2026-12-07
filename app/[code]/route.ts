import { NextResponse } from "next/server";
import { getPostgres } from "@/lib/db";
import { getRedis, URL_CACHE_TTL_SECONDS } from "@/lib/redis";

export async function GET(_request: Request, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const redis = getRedis();
  const cacheKey = `url:${code}`;
  const cachedUrl = await redis.get(cacheKey).catch((error: unknown) => {
    console.error("Could not read URL from Redis", error);
    return null;
  });
  if (cachedUrl) return NextResponse.redirect(cachedUrl, 303);

  const result = await getPostgres().execute<{ long_url: string }>(
    "SELECT long_url FROM urls WHERE short_url = $1",
    [code],
  );
  const originalUrl = result.rows[0]?.long_url;
  if (!originalUrl) {
    return NextResponse.json({ error: "Short URL not found" }, { status: 404 });
  }

  await redis.set(cacheKey, originalUrl, "EX", URL_CACHE_TTL_SECONDS).catch((error: unknown) => {
    console.error("Could not cache URL in Redis", error);
  });
  return NextResponse.redirect(originalUrl, 303);
}
