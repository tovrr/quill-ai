import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

export const SECRET_PREFIX = "quill-v1";

/** The key that seals comes first. The next one only opens values sealed before the first was set. */
function getKeys(): [Buffer, ...Buffer[]] {
  const [first, ...others] = [process.env.MCP_OAUTH_ENCRYPTION_KEY, process.env.BETTER_AUTH_SECRET]
    .map((secret) => secret?.trim() ?? "")
    .filter((secret) => secret !== "")
    .map((secret) => createHash("sha256").update(secret).digest());
  if (!first) throw new Error("oauth_secret_missing");
  return [first, ...others];
}

export function encryptSecret(plainText: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", getKeys()[0], iv);
  const encrypted = Buffer.concat([cipher.update(plainText, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();

  return [
    SECRET_PREFIX,
    iv.toString("base64"),
    tag.toString("base64"),
    encrypted.toString("base64"),
  ].join(":");
}

export function decryptSecret(cipherText: string): string {
  const parts = cipherText.split(":");
  if (parts.length !== 4 || parts[0] !== SECRET_PREFIX) {
    throw new Error("oauth_secret_invalid_format");
  }

  const iv = Buffer.from(parts[1], "base64");
  const tag = Buffer.from(parts[2], "base64");
  const encrypted = Buffer.from(parts[3], "base64");

  let failure: unknown;
  for (const key of getKeys()) {
    try {
      const decipher = createDecipheriv("aes-256-gcm", key, iv);
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString("utf8");
    } catch (error) {
      failure = error;
    }
  }
  throw failure;
}

/** Reads a stored value in either of its two formats, sealed by `encryptSecret` or not. */
export function readStoredSecret(value: string): string {
  return value.startsWith(`${SECRET_PREFIX}:`) ? decryptSecret(value) : value;
}
