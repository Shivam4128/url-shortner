import { NextResponse } from "next/server";
import { getPostgres } from "@/lib/db";
import { getRedis, urlCacheKey, URL_CACHE_TTL_SECONDS } from "@/lib/redis";
import { parseDestination } from "@/lib/url-input";

function notFound() {
  return NextResponse.json({ error: "Short URL not found" }, { status: 404 });
}

export async function GET(_request: Request, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const cacheKey = urlCacheKey(code);
  try {
    const destination = parseDestination(await getRedis().get(cacheKey));
    if (destination) return NextResponse.redirect(destination, 303);
  } catch {
    console.error("Could not read URL from Redis");
  }

  // A committed mapping can be missing from Redis until its Bloom update succeeds.
  const result = await getPostgres().execute<{ long_url: string }>(
    "SELECT long_url FROM urls WHERE short_url = $1",
    [code],
  );
  const destination = parseDestination(result.rows[0]?.long_url);
  if (!destination) return notFound();

  try {
    await getRedis().set(cacheKey, destination.href, "EX", URL_CACHE_TTL_SECONDS);
  } catch {
    console.error("Could not cache URL in Redis");
  }
  return NextResponse.redirect(destination, 303);
}
