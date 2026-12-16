import { createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual } from "node:crypto";

/**
 * Server side of the Android sign-in code (flow in src/lib/mobile-auth.ts). The code handed to
 * the app through the deep link is the one-time token and the app's PKCE challenge, sealed with
 * AES-256-GCM under a key derived from BETTER_AUTH_SECRET. Only this server can open it, and
 * only someone holding the verifier behind the challenge can use it.
 */

/** Same life as the one-time token inside (better-auth plugin, `expiresIn: 2`). */
export const MOBILE_AUTH_CODE_TTL_MS = 2 * 60 * 1000;

type Sealed = { t: string; c: string; e: number };

function key(): Buffer {
  const secret = process.env.BETTER_AUTH_SECRET?.trim();
  if (!secret) throw new Error("mobile_auth_secret_missing");
  return createHash("sha256").update(`quill-mobile-auth-code:${secret}`).digest();
}

export function sealMobileAuthCode(token: string, challenge: string, now = Date.now()): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  const body: Sealed = { t: token, c: challenge, e: now + MOBILE_AUTH_CODE_TTL_MS };
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(body), "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString("base64url");
}

/** The one-time token, or null when the code is forged, expired or the verifier is wrong. */
export function openMobileAuthCode(code: string, verifier: string, now = Date.now()): string | null {
  let body: Sealed;
  try {
    const raw = Buffer.from(code, "base64url");
    if (raw.length < 12 + 16 + 1) return null;
    const decipher = createDecipheriv("aes-256-gcm", key(), raw.subarray(0, 12));
    decipher.setAuthTag(raw.subarray(12, 28));
    body = JSON.parse(Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString("utf8")) as Sealed;
  } catch {
    return null;
  }
  if (typeof body?.t !== "string" || typeof body.c !== "string" || typeof body.e !== "number") return null;
  if (now > body.e) return null;
  const expected = Buffer.from(body.c);
  const actual = Buffer.from(pkceChallenge(verifier));
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null;
  return body.t;
}

/** base64url(SHA-256(verifier)), as the app computes it with crypto.subtle. */
export function pkceChallenge(verifier: string): string {
  return createHash("sha256").update(verifier, "utf8").digest("base64url");
}
