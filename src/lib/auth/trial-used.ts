import { createHmac } from "node:crypto";
import { resolveAuthSecret } from "@/lib/auth/secret";

/**
 * Names, in the limit counters, an address that has already had the free trial. It holds a keyed
 * digest, never the address, so that the table alone does not give it back.
 */
export function trialUsedKey(email: string): string {
  const address = email.trim().toLowerCase();
  return `trial-used:${createHmac("sha256", resolveAuthSecret()).update(`trial-used:${address}`).digest("hex")}`;
}
