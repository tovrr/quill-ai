import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";
import { FR } from "@/lib/i18n/fr";
import { inEnglish, translate, type Translate } from "@/lib/i18n/translate";

const pending = vi.hoisted(() => [] as Array<() => Promise<void>>);
const checkRateLimit = vi.hoisted(() => vi.fn());
vi.mock("next/server", () => ({ after: (task: () => Promise<void>) => void pending.push(task) }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => ({ value: "fr" }) }) }));
vi.mock("@/lib/observability/rate-limit", () => ({ checkRateLimit }));

import { tokenFromHash } from "@/lib/auth/password-forms";
import { resetEmail, sendPasswordReset } from "@/lib/auth/password-reset";
import { accountLink } from "@/lib/email/account-email";
import { isEmailConfigured, sendEmail } from "@/lib/email/send";

const request = { user: { id: "u1", email: "ana@example.com" }, token: "tok123", origin: "https://nirlo.app" };
const fetchMock = vi.fn();
const runPending = async () => {
  for (const task of pending.splice(0)) await task();
};

beforeEach(() => {
  pending.length = 0;
  vi.stubEnv("RESEND_API_KEY", "key");
  vi.stubEnv("EMAIL_FROM", "Nirlo <no-reply@example.com>");
  vi.stubGlobal("fetch", fetchMock.mockReset().mockResolvedValue(new Response("{}")));
  checkRateLimit.mockReset().mockResolvedValue({ allowed: true });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("the link of a forgotten password", () => {
  it("keeps the token in the fragment, where the page finds it", () => {
    const url = new URL(accountLink("https://nirlo.app", "/reset-password", "a+b/c&d"));
    expect(url.pathname + url.search).toBe("/reset-password");
    expect(tokenFromHash(url.hash)).toBe("a+b/c&d");
    expect(tokenFromHash("")).toBe("");
  });
});

describe("the email of a forgotten password", () => {
  const french: Translate = (message, values) => translate(FR, message, values);
  it.each([
    ["en", inEnglish, "ignore this email"],
    ["fr", french, "ignorez cet e-mail"],
  ] as const)("holds the link in its two versions: %s", (locale, t, words) => {
    const link = accountLink("https://nirlo.app", "/reset-password", "tok123");
    const email = resetEmail({ to: "ana@example.com", link, locale, t });
    for (const body of [email.text, email.html]) {
      expect(body).toContain(link);
      expect(body).toContain(words);
    }
    expect(email.html).toContain(`<html lang="${locale}">`);
  });
});

describe("sendPasswordReset", () => {
  it("answers before the email leaves, then sends it in the language of the request", async () => {
    await sendPasswordReset(request);
    expect(fetchMock).not.toHaveBeenCalled();
    await runPending();
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://api.resend.com/emails");
    const body = JSON.parse(init.body);
    expect(body.to).toEqual(["ana@example.com"]);
    expect(body.from).toBe("Nirlo <no-reply@example.com>");
    expect(body.subject).toBe(FR["Your link to choose a new Nirlo password"]);
  });

  it("sends nothing over the limit of the account", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    checkRateLimit.mockResolvedValue({ allowed: false });
    await sendPasswordReset(request);
    await runPending();
    expect(checkRateLimit).toHaveBeenCalledWith(expect.objectContaining({ key: "password-reset:u1", max: 3 }));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("logs a refusal without the address or the token", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    fetchMock.mockResolvedValue(new Response("ana@example.com is not allowed", { status: 403 }));
    await sendPasswordReset(request);
    await runPending();
    const lines = JSON.stringify(log.mock.calls);
    expect(lines).toContain("email_refused_403");
    expect(lines).not.toMatch(/ana@|tok123/);
  });
});

describe("sendEmail", () => {
  it("needs both settings", async () => {
    vi.stubEnv("EMAIL_FROM", "");
    expect(isEmailConfigured()).toBe(false);
    await expect(sendEmail({ to: "a@b.co", subject: "s", text: "t", html: "h" })).rejects.toThrow("email_not_configured");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("what a new password clears", () => {
  it.each([
    ["deleteVerificationsOfUser", ["u1"], '"verification"."value" = $1'],
    ["deleteVerificationsOfUser", ["u1", "v1"], '("verification"."value" = $1 and "verification"."id" <> $2)'],
    ["deleteApiKeysOfUser", ["u1"], '"user_api_key"."userId" = $1'],
  ] as const)("%s(%s) only touches the rows of the user", async (name, args, condition) => {
    vi.stubEnv("DATABASE_URL", "postgresql://user:pw@db.example.com/app");
    const { db } = await import("@/db");
    const helpers = await import("@/lib/data/db-helpers");
    const where = vi.fn();
    vi.spyOn(db, "delete").mockReturnValue({ where } as never);
    await helpers[name](...(args as readonly [string]));
    const { sql, params } = new PgDialect().sqlToQuery(where.mock.calls[0][0]);
    expect([sql, params]).toEqual([condition, [...args]]);
  });
});
