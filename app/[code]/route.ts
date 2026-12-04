import { NextResponse } from "next/server";
import { getPostgres } from "@/lib/db";
import { getRedis } from "@/lib/redis";

export async function GET(_request: Request, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const redis = getRedis();
  let originalUrl = await redis.get(`url:${code}`);
  if (!originalUrl) {
    const result = await getPostgres().execute<{ long_url: string }>("SELECT long_url FROM urls WHERE short_url = $1", [code]);
    originalUrl = result.rows[0]?.long_url ?? null;
    if (originalUrl) await redis.set(`url:${code}`, originalUrl);
  }
  if (!originalUrl) return NextResponse.json({ error: "Short URL not found" }, { status: 404 });
  return NextResponse.redirect(originalUrl);
}
