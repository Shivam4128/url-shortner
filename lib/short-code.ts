import { randomBytes } from "node:crypto";

export function createShortCode(): string {
  return randomBytes(4).toString("base64url");
}
