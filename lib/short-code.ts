import { createHash } from "node:crypto";

const SHORT_CODE_LENGTH = 7;

export function createShortCode(normalizedUrl: string, retryCounter: number): string {
  return createHash("sha1")
    .update(`${normalizedUrl}:${retryCounter}`)
    .digest("hex")
    .slice(0, SHORT_CODE_LENGTH);
}
