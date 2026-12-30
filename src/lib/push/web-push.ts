import { createCipheriv, createECDH, createHash, createPrivateKey, hkdfSync, randomBytes, sign, type ECDH } from "node:crypto";
import { resolveAuthSecret } from "@/lib/auth/secret";

/**
 * Web Push, without a package: the text is encrypted for one browser (RFC 8291, RFC 8188), and the
 * request is signed with the key of this server (VAPID, RFC 8292). The push service of the browser
 * (Google, Apple, Mozilla, Microsoft) carries the text without being able to read it.
 */

export type PushTarget = { endpoint: string; p256dh: string; auth: string };

const TOKEN_LIFE_SECONDS = 12 * 60 * 60;
const RECORD_SIZE = 4096;
const SEND_TIMEOUT_MS = 5_000;

/** The server only ever sends to these hosts: the address comes from the browser, so from anyone. */
const PUSH_HOSTS = ["fcm.googleapis.com", "updates.push.services.mozilla.com", "web.push.apple.com"];
const PUSH_HOST_SUFFIXES = [".push.services.mozilla.com", ".push.apple.com", ".notify.windows.com"];

export function isPushEndpoint(endpoint: string): boolean {
  if (!URL.canParse(endpoint)) return false;
  const { protocol, hostname, port, username, password } = new URL(endpoint);
  if (protocol !== "https:" || port || username || password) return false;
  return PUSH_HOSTS.includes(hostname) || PUSH_HOST_SUFFIXES.some((suffix) => hostname.endsWith(suffix));
}

/** Whether a browser can really be written to with these keys. */
export function arePushKeys(p256dh: string, auth: string): boolean {
  try {
    encryptPush("", { p256dh, auth });
    return Buffer.from(auth, "base64url").length === 16;
  } catch {
    return false;
  }
}

/** The signing key, made from the secret of the site: a new secret signs everyone out, and ends the alerts too. */
function serverKey(): ECDH {
  const key = createECDH("prime256v1");
  key.setPrivateKey(createHash("sha256").update(`nirlo-web-push:${resolveAuthSecret()}`).digest());
  return key;
}

/** Given to the browser, which then accepts alerts signed with this key only. */
export function pushPublicKey(): string {
  return serverKey().getPublicKey("base64url");
}

function authorization(endpoint: string, now: number): string {
  const key = serverKey();
  const publicKey = key.getPublicKey();
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const content = `${encode({ typ: "JWT", alg: "ES256" })}.${encode({
    aud: new URL(endpoint).origin,
    exp: Math.floor(now / 1000) + TOKEN_LIFE_SECONDS,
    sub: "https://nirlo.app",
  })}`;
  const privateKey = createPrivateKey({
    format: "jwk",
    key: {
      kty: "EC",
      crv: "P-256",
      // Node drops the leading zeros of a private key, which a JWK must keep.
      d: Buffer.concat([Buffer.alloc(32), key.getPrivateKey()]).subarray(-32).toString("base64url"),
      x: publicKey.subarray(1, 33).toString("base64url"),
      y: publicKey.subarray(33).toString("base64url"),
    },
  });
  const signature = sign("sha256", Buffer.from(content), { key: privateKey, dsaEncoding: "ieee-p1363" });
  return `vapid t=${content}.${signature.toString("base64url")}, k=${publicKey.toString("base64url")}`;
}

/** The body of the request. `sender` and `salt` are new for each message; only the test vector gives them. */
export function encryptPush(
  text: string,
  { p256dh, auth }: Pick<PushTarget, "p256dh" | "auth">,
  sender: ECDH = newSender(),
  salt: Buffer = randomBytes(16),
): Buffer {
  const receiverKey = Buffer.from(p256dh, "base64url");
  const senderKey = sender.getPublicKey();
  const secret = Buffer.from(
    hkdfSync(
      "sha256",
      sender.computeSecret(receiverKey),
      Buffer.from(auth, "base64url"),
      Buffer.concat([Buffer.from("WebPush: info\0"), receiverKey, senderKey]),
      32,
    ),
  );
  const derive = (info: string, length: number) => Buffer.from(hkdfSync("sha256", secret, salt, info, length));
  const cipher = createCipheriv("aes-128-gcm", derive("Content-Encoding: aes128gcm\0", 16), derive("Content-Encoding: nonce\0", 12));
  const size = Buffer.alloc(4);
  size.writeUInt32BE(RECORD_SIZE);
  // The final 2 marks the only record of the message.
  const encrypted = Buffer.concat([cipher.update(text, "utf8"), cipher.update(Buffer.from([2])), cipher.final(), cipher.getAuthTag()]);
  return Buffer.concat([salt, size, Buffer.from([senderKey.length]), senderKey, encrypted]);
}

function newSender(): ECDH {
  const sender = createECDH("prime256v1");
  sender.generateKeys();
  return sender;
}

export type PushOptions = {
  /** How long the push service keeps the alert for a device that is off. */
  ttlSeconds: number;
  urgent: boolean;
  /** An alert not delivered yet is replaced by a newer one of the same topic. */
  topic: string;
};

/** The HTTP status of the push service: 201 when it took the alert, 404 or 410 when the browser is gone. */
export async function sendPush(target: PushTarget, text: string, options: PushOptions): Promise<number> {
  const response = await fetch(target.endpoint, {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    headers: {
      authorization: authorization(target.endpoint, Date.now()),
      "content-encoding": "aes128gcm",
      "content-type": "application/octet-stream",
      ttl: String(options.ttlSeconds),
      urgency: options.urgent ? "high" : "normal",
      topic: createHash("sha256").update(options.topic).digest("base64url").slice(0, 32),
    },
    body: new Uint8Array(encryptPush(text, target)),
  });
  await response.body?.cancel();
  return response.status;
}
