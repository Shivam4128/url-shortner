const MAX_REQUEST_BYTES = 16 * 1024;
const MAX_URL_LENGTH = 8 * 1024;

export class UrlInputError extends Error {
  constructor(message: string, readonly status: 400 | 413 = 400) {
    super(message);
  }
}

/** Accept only explicit HTTP(S) destinations without embedded credentials. */
export function parseDestination(value: unknown): URL | null {
  if (typeof value !== "string") return null;
  const input = value.trim();
  if (!/^https?:\/\/[^/\\?#]/i.test(input) || /[\x00-\x1f\x7f\\]/.test(input)) {
    return null;
  }
  try {
    const url = new URL(input);
    if (url.username || url.password) return null;
    return url;
  } catch {
    return null;
  }
}

export async function readShortenRequest(request: Request): Promise<string> {
  const reader = request.body?.getReader();
  if (!reader) throw new UrlInputError("A JSON body containing a URL is required");

  let bytes = 0;
  let json = "";
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let body: unknown;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > MAX_REQUEST_BYTES) {
        throw new UrlInputError("Request body is too large", 413);
      }
      json += decoder.decode(value, { stream: true });
    }
    body = JSON.parse(json + decoder.decode());
  } catch (error) {
    void reader.cancel().catch(() => {});
    if (error instanceof UrlInputError) throw error;
    throw new UrlInputError("Invalid JSON body");
  } finally {
    reader.releaseLock();
  }

  const destination = parseDestination(
    body && typeof body === "object" && "url" in body ? body.url : undefined,
  );
  if (!destination) throw new UrlInputError("A valid absolute HTTP or HTTPS URL is required");

  const normalizedUrl = destination.href;
  if (normalizedUrl.length > MAX_URL_LENGTH) throw new UrlInputError("URL is too long");
  return normalizedUrl;
}
