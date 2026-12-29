import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import { proxy } from "@/proxy";

const visit = (path: string, cookie?: string) => {
  const response = proxy(new NextRequest(`https://nirlo.app${path}`, { headers: cookie ? { cookie } : {} }));
  return { saved: response.cookies.get("nirlo-locale"), seenByPage: response.headers.get("x-middleware-request-cookie") };
};

describe("arriving on a French page", () => {
  it.each(["/fr", "/fr/pricing", "/fr?from=search"])("opens the app in French after %s", (path) => {
    const { saved, seenByPage } = visit(path);
    expect(saved).toMatchObject({ value: "fr", path: "/", sameSite: "lax", secure: true, maxAge: 31536000 });
    expect(saved?.httpOnly).toBeFalsy();
    expect(seenByPage).toBe("nirlo-locale=fr");
  });

  it("keeps the other cookies for the page", () => {
    expect(visit("/fr", "session=abc").seenByPage).toBe("session=abc; nirlo-locale=fr");
  });

  it.each(["en", "fr"])("keeps the language already chosen: %s", (chosen) => {
    const { saved, seenByPage } = visit("/fr", `nirlo-locale=${chosen}`);
    expect(saved).toBeUndefined();
    expect(seenByPage).toBe(`nirlo-locale=${chosen}`);
  });

  it.each(["/", "/pricing", "/agent", "/free"])("changes nothing on %s", (path) => {
    expect(visit(path).saved).toBeUndefined();
  });
});
