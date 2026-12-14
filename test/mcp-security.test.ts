import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  assertPublicUrl,
  checkOutboundUrl,
  guardedFetch,
  isPrivateAddress,
  OutboundUrlRefused,
} from "@/lib/extensions/mcp-url-guard";
import { encryptMcpAuthToken, readMcpAuthToken, resolveMcpBearerToken } from "@/lib/extensions/mcp-oauth";
import { toPublicMcpServer } from "@/lib/extensions/mcp-server-view";
import { MCP_REGISTRY } from "@/lib/extensions/mcp-registry";

const PROD = { production: true } as const;

function refusal(fn: () => unknown): string | undefined {
  try {
    fn();
  } catch (err) {
    return err instanceof OutboundUrlRefused ? err.code : `other:${String(err)}`;
  }
  return undefined;
}

async function asyncRefusal(promise: Promise<unknown>): Promise<string | undefined> {
  try {
    await promise;
  } catch (err) {
    return err instanceof OutboundUrlRefused ? err.code : `other:${String(err)}`;
  }
  return undefined;
}

describe("isPrivateAddress", () => {
  it.each([
    "127.0.0.1",
    "10.1.2.3",
    "172.16.0.1",
    "172.31.255.255",
    "192.168.1.1",
    "169.254.169.254",
    "100.64.0.1",
    "0.0.0.0",
    "224.0.0.1",
    "::1",
    "::",
    "fe80::1",
    "fd00::1",
    "::ffff:127.0.0.1",
    "::ffff:7f00:1",
    "64:ff9b::a00:1",
    "64:ff9b:1::1",
    "2002:7f00:1::",
    "2002:a9fe:a9fe::1",
    "2001:0:4136:e378::1",
  ])("refuses %s", (ip) => {
    expect(isPrivateAddress(ip)).toBe(true);
  });

  it.each(["8.8.8.8", "1.1.1.1", "172.32.0.1", "2606:4700:4700::1111", "::ffff:8.8.8.8", "2002:808:808::1", "2001:4860::8888"])("allows %s", (ip) => {
    expect(isPrivateAddress(ip)).toBe(false);
  });
});

describe("checkOutboundUrl in production", () => {
  it.each([
    ["http://api.example.com/mcp", "url_https_required"],
    ["https://localhost/mcp", "url_host_forbidden"],
    ["https://127.0.0.1/mcp", "url_host_forbidden"],
    ["https://2130706433/mcp", "url_host_forbidden"],
    ["https://0x7f.1/mcp", "url_host_forbidden"],
    ["https://[::1]/mcp", "url_host_forbidden"],
    ["https://[::ffff:169.254.169.254]/latest", "url_host_forbidden"],
    ["https://169.254.169.254/latest/meta-data", "url_host_forbidden"],
    ["https://10.0.0.5/mcp", "url_host_forbidden"],
    ["https://db.internal/mcp", "url_host_forbidden"],
    ["https://printer.local/", "url_host_forbidden"],
    ["https://intranet/", "url_host_forbidden"],
    ["https://user:pass@api.example.com/", "url_credentials_forbidden"],
    ["file:///etc/passwd", "url_protocol_invalid"],
    ["not a url", "url_invalid"],
  ])("refuses %s", (url, code) => {
    expect(refusal(() => checkOutboundUrl(url, PROD))).toBe(code);
  });

  it("accepts a public https URL", () => {
    expect(checkOutboundUrl("https://api.example.com/mcp", PROD).toString()).toBe("https://api.example.com/mcp");
  });

  it("allows plain http and localhost outside production, for local MCP servers", () => {
    expect(refusal(() => checkOutboundUrl("http://localhost:8811", { production: false }))).toBeUndefined();
    expect(refusal(() => checkOutboundUrl("https://user:pass@localhost", { production: false }))).toBe(
      "url_credentials_forbidden",
    );
  });
});

describe("assertPublicUrl", () => {
  it("refuses a public name that resolves to a private address", async () => {
    const resolve = async () => ["10.0.0.5"];
    expect(await asyncRefusal(assertPublicUrl("https://evil.example.com", { ...PROD, resolve }))).toBe("url_host_forbidden");
  });

  it("refuses a name with one private address among public ones", async () => {
    const resolve = async () => ["93.184.216.34", "127.0.0.1"];
    expect(await asyncRefusal(assertPublicUrl("https://evil.example.com", { ...PROD, resolve }))).toBe("url_host_forbidden");
  });

  it("refuses a name that does not resolve", async () => {
    const resolve = async () => {
      throw new Error("ENOTFOUND");
    };
    expect(await asyncRefusal(assertPublicUrl("https://nope.example.com", { ...PROD, resolve }))).toBe(
      "url_resolution_failed",
    );
  });

  it("accepts a name that resolves only to public addresses", async () => {
    const resolve = async () => ["93.184.216.34", "2606:2800:220:1:248:1893:25c8:1946"];
    expect(await asyncRefusal(assertPublicUrl("https://api.example.com", { ...PROD, resolve }))).toBeUndefined();
  });
});

describe("guardedFetch", () => {
  afterEach(() => vi.unstubAllGlobals());
  const resolve = async () => ["93.184.216.34"];

  it("never calls fetch for an internal host", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    expect(await asyncRefusal(guardedFetch("https://169.254.169.254/latest", {}, PROD))).toBe("url_host_forbidden");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("does not follow redirects and refuses a redirect answer", async () => {
    const fetchMock = vi.fn(async () => new Response(null, { status: 302, headers: { location: "http://127.0.0.1/" } }));
    vi.stubGlobal("fetch", fetchMock);
    expect(await asyncRefusal(guardedFetch("https://api.example.com/tools", {}, { ...PROD, resolve }))).toBe(
      "url_redirect_forbidden",
    );
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ redirect: "manual" });
  });

  it("refuses a body over the size cap, declared or streamed", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("x".repeat(100), { status: 200, headers: { "content-length": "100" } })));
    expect(await asyncRefusal(guardedFetch("https://api.example.com/tools", {}, { ...PROD, resolve, maxBytes: 50 }))).toBe(
      "url_response_too_large",
    );
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (let i = 0; i < 10; i++) controller.enqueue(new Uint8Array(10));
        controller.close();
      },
    });
    vi.stubGlobal("fetch", vi.fn(async () => new Response(stream, { status: 200 })));
    expect(await asyncRefusal(guardedFetch("https://api.example.com/tools", {}, { ...PROD, resolve, maxBytes: 50 }))).toBe(
      "url_response_too_large",
    );
  });

  it("times out a body that arrives too slowly, not only the headers", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: unknown, init: RequestInit) => {
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new TextEncoder().encode("{"));
            init.signal?.addEventListener("abort", () => controller.error(new Error("aborted")));
          },
        });
        return new Response(stream, { status: 200 });
      }),
    );
    const outcome = await asyncRefusal(guardedFetch("https://api.example.com/tools", {}, { ...PROD, resolve, timeoutMs: 30 }));
    expect(outcome).toMatch(/aborted/);
  });

  it("returns the answer of a public host, with a timeout signal", async () => {
    const fetchMock = vi.fn(async () => new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const res = await guardedFetch("https://api.example.com/tools", { headers: { a: "b" } }, { ...PROD, resolve });
    expect(res.status).toBe(200);
    const init = fetchMock.mock.calls[0][1] as RequestInit;
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(init.headers).toEqual({ a: "b" });
  });
});

describe("MCP tokens at rest", () => {
  beforeAll(() => {
    vi.stubEnv("MCP_OAUTH_ENCRYPTION_KEY", "test-key-for-mcp-security-tests");
  });

  it("encrypts a token and reads it back", () => {
    const stored = encryptMcpAuthToken("secret-token");
    expect(stored).not.toContain("secret-token");
    expect(stored.startsWith("quill-v1:")).toBe(true);
    expect(readMcpAuthToken(stored)).toBe("secret-token");
    expect(resolveMcpBearerToken({ authToken: stored, oauthAccessTokenEnc: null })).toBe("secret-token");
  });

  it("still reads a token saved in plain text before this change", () => {
    expect(readMcpAuthToken("legacy-plain-token")).toBe("legacy-plain-token");
    expect(readMcpAuthToken(null)).toBeNull();
  });
});

describe("toPublicMcpServer", () => {
  it("drops tokens, secrets and the OAuth state, and says whether a token is set", () => {
    const view = toPublicMcpServer({
      id: "s1",
      name: "GitHub",
      url: "https://example.com",
      authToken: "quill-v1:a:b:c",
      oauthClientSecretEnc: "quill-v1:d:e:f",
      oauthAccessTokenEnc: "quill-v1:g:h:i",
      oauthRefreshTokenEnc: null,
      oauthState: "state-123",
      oauthClientId: "client",
    });
    expect(view).toEqual({
      id: "s1",
      name: "GitHub",
      url: "https://example.com",
      oauthClientId: "client",
      hasAuthToken: true,
      hasOAuthClientSecret: true,
    });
  });
});

describe("MCP registry", () => {
  it("lists no local or private server", () => {
    for (const entry of MCP_REGISTRY) {
      expect(refusal(() => checkOutboundUrl(entry.url, PROD)), entry.id).toBeUndefined();
    }
  });
});
