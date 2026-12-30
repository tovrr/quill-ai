import { createDecipheriv, createECDH, createPublicKey, hkdfSync, verify } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import { arePushKeys, encryptPush, isPushEndpoint, pushPublicKey, sendPush } from "@/lib/push/web-push";

const b64 = (text: string) => Buffer.from(text, "base64url");
// The example of RFC 8291, section 5 and appendix A.
const RFC = {
  sender: "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw",
  receiver: "q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94",
  p256dh: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
  auth: "BTBZMqHH6r4Tts7J_aSIgg",
  salt: "DGv6ra1nlYgDCS1FRnbzlw",
  text: "When I grow up, I want to be a watermelon",
  body: "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN",
};
const target = { endpoint: "https://fcm.googleapis.com/fcm/send/abc", p256dh: RFC.p256dh, auth: RFC.auth };

afterEach(() => vi.unstubAllGlobals());

/** What the browser does with the body it receives. */
function decrypt(body: Buffer): string {
  const salt = body.subarray(0, 16);
  const senderKey = body.subarray(21, 21 + body[20]);
  const encrypted = body.subarray(21 + body[20]);
  const receiver = createECDH("prime256v1");
  receiver.setPrivateKey(b64(RFC.receiver));
  const info = Buffer.concat([Buffer.from("WebPush: info\0"), b64(RFC.p256dh), senderKey]);
  const secret = Buffer.from(hkdfSync("sha256", receiver.computeSecret(senderKey), b64(RFC.auth), info, 32));
  const derive = (name: string, length: number) => Buffer.from(hkdfSync("sha256", secret, salt, `Content-Encoding: ${name}\0`, length));
  const decipher = createDecipheriv("aes-128-gcm", derive("aes128gcm", 16), derive("nonce", 12));
  decipher.setAuthTag(encrypted.subarray(-16));
  const plain = Buffer.concat([decipher.update(encrypted.subarray(0, -16)), decipher.final()]);
  expect(plain.at(-1)).toBe(2);
  return plain.subarray(0, -1).toString("utf8");
}

it("encrypts the example of the standard byte for byte", () => {
  const sender = createECDH("prime256v1");
  sender.setPrivateKey(b64(RFC.sender));
  expect(encryptPush(RFC.text, target, sender, b64(RFC.salt)).toString("base64url")).toBe(RFC.body);
});

it("sends a text only the browser can read, signed with the public key it was given", async () => {
  const fetchMock = vi.fn<typeof fetch>(async () => new Response(null, { status: 201 }));
  vi.stubGlobal("fetch", fetchMock);
  expect(await sendPush(target, "« Été » 🐝", { ttlSeconds: 300, urgent: true, topic: "agent-request-r1" })).toBe(201);

  const [url, init] = fetchMock.mock.calls[0];
  const headers = init?.headers as Record<string, string>;
  expect(url).toBe(target.endpoint);
  expect(init?.redirect).toBe("error");
  expect(headers).toMatchObject({ ttl: "300", urgency: "high", "content-encoding": "aes128gcm" });
  expect(headers.topic).toMatch(/^[\w-]{32}$/);
  expect(decrypt(Buffer.from(init?.body as Uint8Array))).toBe("« Été » 🐝");

  const [, head, claims, signature, key] = /^vapid t=([\w-]+)\.([\w-]+)\.([\w-]+), k=([\w-]+)$/.exec(headers.authorization) ?? [];
  expect(key).toBe(pushPublicKey());
  const { aud, exp } = JSON.parse(b64(claims).toString()) as { aud: string; exp: number };
  expect(aud).toBe("https://fcm.googleapis.com");
  expect(exp).toBeLessThan(Date.now() / 1000 + 24 * 3600);
  const point = b64(key);
  const publicKey = createPublicKey({
    format: "jwk",
    key: { kty: "EC", crv: "P-256", x: point.subarray(1, 33).toString("base64url"), y: point.subarray(33).toString("base64url") },
  });
  expect(verify("sha256", Buffer.from(`${head}.${claims}`), { key: publicKey, dsaEncoding: "ieee-p1363" }, b64(signature))).toBe(true);
});

it.each([
  "https://fcm.googleapis.com/fcm/send/abc",
  "https://updates.push.services.mozilla.com/wpush/v2/abc",
  "https://web.push.apple.com/abc",
  "https://wns2-par02p.notify.windows.com/w/?token=abc",
])("accepts the push service of a browser: %s", (endpoint) => expect(isPushEndpoint(endpoint)).toBe(true));

it.each([
  "",
  "http://fcm.googleapis.com/abc",
  "https://localhost/abc",
  "https://169.254.169.254/latest",
  "https://fcm.googleapis.com.example.com/abc",
  "https://examplenotify.windows.com/abc",
  "https://fcm.googleapis.com:8443/abc",
  "https://fcm.googleapis.com@example.com/abc",
])("never writes to any other address: %s", (endpoint) => expect(isPushEndpoint(endpoint)).toBe(false));

it("refuses keys that no browser has", () => {
  expect(arePushKeys(RFC.p256dh, RFC.auth)).toBe(true);
  expect(arePushKeys(RFC.p256dh, "short")).toBe(false);
  expect(arePushKeys(`${RFC.p256dh.slice(0, -4)}AAAA`, RFC.auth)).toBe(false);
  expect(arePushKeys("", RFC.auth)).toBe(false);
});
