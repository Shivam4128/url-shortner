import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { getPostgres } from "@/lib/db";
import { getRedis, URL_CACHE_TTL_SECONDS } from "@/lib/redis";
import { createShortCode } from "@/lib/short-code";

export async function POST(request: Request) {
  try {
    const { url } = await request.json();
    const parsed = new URL(url);
    if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('Only HTTP and HTTPS URLs are supported');
    const code = createShortCode();
    await getPostgres().execute(
      "INSERT INTO urls (id, short_url, long_url) VALUES ($1, $2, $3)",
      [randomUUID(), code, parsed.toString()],
    );
    await getRedis().set(`url:${code}`, parsed.toString(), "EX", URL_CACHE_TTL_SECONDS);
    const baseUrl = process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000";
    return NextResponse.json({ code, shortUrl: `${baseUrl}/${code}` }, { status: 201 });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Invalid URL" }, { status: 400 });
  }
}
