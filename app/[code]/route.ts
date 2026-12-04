import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { redis } from "@/lib/redis";

export async function GET(_request: Request, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  let originalUrl = await redis.get(`url:${code}`);
  if (!originalUrl) {
    const result = await db.query<{ original_url: string }>("SELECT original_url FROM urls WHERE code = $1", [code]);
    originalUrl = result.rows[0]?.original_url ?? null;
    if (originalUrl) await redis.set(`url:${code}`, originalUrl);
  }
  if (!originalUrl) return NextResponse.json({ error: "Short URL not found" }, { status: 404 });
  return NextResponse.redirect(originalUrl);
}
