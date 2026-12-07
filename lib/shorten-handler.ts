import { createUrl, ShortCodeExhaustedError } from "./create-url";
import { readShortenRequest, UrlInputError } from "./url-input";

export async function handleShorten(request: Request, legacyResponse = false): Promise<Response> {
  try {
    const originalUrl = await readShortenRequest(request);
    const baseUrl = (process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000").replace(/\/+$/, "");
    const shortCode = await createUrl(originalUrl);
    const shortUrl = `${baseUrl}/${shortCode}`;
    const body = legacyResponse ? { code: shortCode, shortUrl } : { shortCode, shortUrl, originalUrl };
    return Response.json(body, { status: 201 });
  } catch (error) {
    if (error instanceof UrlInputError) {
      return Response.json({ error: error.message }, { status: error.status });
    }
    if (error instanceof ShortCodeExhaustedError) {
      return Response.json({ error: error.message }, { status: 409 });
    }
    console.error("Could not create URL mapping in PostgreSQL");
    return Response.json({ error: "Unable to shorten URL" }, { status: 500 });
  }
}
