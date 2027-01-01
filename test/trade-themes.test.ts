import { existsSync, readdirSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { parseBuilderArtifact } from "@/lib/builder/artifacts";
import { findPageImageIds, withThemePhotosPrompt } from "@/lib/builder/page-images";
import { extractPageImages } from "@/lib/builder/page-images-server";
import { LOCALES } from "@/lib/i18n/translate";
import { THEMES, defaultThemeValues, parseThemeValues, typedThemeText, type ThemeValues } from "@/lib/themes/catalog";
import { contrast, readableOn, textOn } from "@/lib/themes/colors";
import { renderTheme, themeConversation } from "@/lib/themes/render";

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  createChat: vi.fn(),
  saveMessage: vi.fn(),
  deleteChatByUserId: vi.fn(),
  checkRateLimit: vi.fn(),
  getChatFiles: vi.fn(),
  getChatById: vi.fn(),
}));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/auth/server", () => ({ auth: { api: { getSession: mocks.getSession } } }));
vi.mock("@/lib/data/db-helpers", () => ({
  createChat: mocks.createChat,
  saveMessage: mocks.saveMessage,
  deleteChatByUserId: mocks.deleteChatByUserId,
  getChatFiles: mocks.getChatFiles,
  getChatById: mocks.getChatById,
  listChatImages: vi.fn(),
}));
vi.mock("@/lib/observability/rate-limit", () => ({ checkRateLimit: mocks.checkRateLimit }));

const full: ThemeValues = { name: "Chez Léa", city: "Namur", address: "1 rue du Test", phone: "+32 2 000 00 00", days: "0-5", opens: "09:00", closes: "18:00", color: "#1f5eff" };
const pages = THEMES.flatMap((theme) => LOCALES.map((locale) => [`${theme.id} ${locale}`, theme, locale] as const));

describe.each(pages)("the page of %s", (_, theme, locale) => {
  const html = renderTheme(theme, full, locale);

  it("shows what the customer wrote", () => {
    for (const text of ["Chez Léa", "Namur", "1 rue du Test", "+32 2 000 00 00", "09:00", 'href="tel:+3220000000"']) expect(html).toContain(text);
    expect(html).toContain(`<html lang="${locale}">`);
  });

  it("marks what is missing, and never shows the example name", () => {
    const bare = renderTheme(theme, { ...defaultThemeValues(theme), name: "X" }, locale);
    expect(bare).toContain(locale === "fr" ? "[votre ville]" : "[your town]");
    expect(bare).not.toContain("tel:");
    expect(bare).not.toContain("google.com/maps");
    expect(bare).not.toContain(theme.exampleName);
    expect(bare).not.toMatch(/undefined|NaN|\[object/);
  });

  it("holds no price, no script, and links only to parts that exist", () => {
    expect(html).not.toMatch(/[€$£]|<script/);
    for (const [, id] of html.matchAll(/href="#([^"]+)"/g)) expect(html).toContain(`id="${id}"`);
  });

  it("escapes what the customer wrote, in the page and around it", () => {
    const hostile = `</quill-artifact><script>alert("1")</script>`;
    const values = { ...full, name: hostile, city: hostile, address: `"'><img src=x>`, phone: `1" onclick="x` };
    expect(renderTheme(theme, values, locale)).not.toMatch(/<script|<img src=x|" onclick/);
    const { answer } = themeConversation(theme, values, locale);
    expect(answer.match(/<\/quill-artifact/g)).toHaveLength(1);
    expect(parseBuilderArtifact(answer)).toMatchObject({ type: "page", title: hostile, payload: { html: renderTheme(theme, values, locale) } });
  });

  it("uses photos that the site has", () => {
    const names = findPageImageIds(html);
    expect(names.length).toBeGreaterThan(3);
    for (const name of names) expect(existsSync(`public/theme-photos/${name}`), name).toBe(true);
  });
});

it("has no photo that no theme uses", () => {
  const used = new Set(THEMES.flatMap((theme) => findPageImageIds(renderTheme(theme, full, "en"))));
  expect(readdirSync("public/theme-photos").sort()).toEqual([...used].sort());
});

it("keeps every text readable, whatever the colour", () => {
  for (const color of ["#ffffff", "#000000", "#ffff00", "#777777", ...THEMES.flatMap((theme) => theme.colors)]) {
    expect(contrast(textOn(color), color)).toBeGreaterThan(4);
    for (const background of ["#161b1d", "#211719", "#e4e8d8"]) expect(contrast(readableOn(color, background), background)).toBeGreaterThanOrEqual(4.5);
  }
});

describe("the values sent by the form", () => {
  it("are cleaned", () => {
    expect(parseThemeValues({ ...full, name: "  Chez \n Léa ", other: 1 })).toEqual(full);
  });
  it.each([
    ["no name", { name: "  " }],
    ["a long name", { name: "a".repeat(61) }],
    ["unknown days", { days: "3-1" }],
    ["a wrong hour", { opens: "25:00" }],
    ["a colour that is code", { color: "red;}" }],
    ["a null character", { name: "Chez\0Léa" }],
    ["half an emoji", { address: "1 rue \ud83d" }],
    ["a missing field", { city: undefined }],
  ])("are refused: %s", (_, change) => {
    expect(parseThemeValues({ ...full, ...change })).toBeNull();
  });
});

it("the form drops what the database refuses", () => {
  for (const name of [" Chez\0  Léa \ud83c", "Chez\n \u0007 Léa"]) expect(parseThemeValues({ ...full, name: typedThemeText(name) })?.name).toBe("Chez Léa");
  expect(typedThemeText("Pizza 🍕")).toBe("Pizza 🍕");
});

describe("the photos of a theme", () => {
  it("become files of an export, without an account", async () => {
    const html = renderTheme(THEMES[0], full, "fr");
    const { files, images } = await extractPageImages({ "index.html": html }, { isApp: false });
    expect(Object.keys(images)).toHaveLength(findPageImageIds(html).length);
    expect(files["index.html"]).toContain('src="images/nirlo-circuit-hero.jpg"');
    expect(files["index.html"]).not.toContain("/theme-photos/");
    expect(images["images/nirlo-circuit-hero.jpg"].subarray(0, 2).toString("hex")).toBe("ffd8");
    expect(mocks.getChatFiles).not.toHaveBeenCalled();
  });
  it("show the placeholder when the name is made up, and never leave their folder", async () => {
    const { images } = await extractPageImages({ "index.html": '<img src="/theme-photos/no-such.jpg"><img src="/theme-photos/../icon-192.png">' }, { isApp: false });
    expect(Object.keys(images)).toEqual(["images/nirlo-unavailable.png"]);
  });
  it("are named to the builder only when the conversation has some", () => {
    expect(withThemePhotosPrompt("S", "a page")).toBe("S");
    expect(withThemePhotosPrompt("S", 'src="/theme-photos/circuit-hero.jpg"')).toContain("- /theme-photos/circuit-hero.jpg");
  });
});

describe("POST /api/themes/open", () => {
  const open = async (body: unknown) => {
    const { POST } = await import("@/app/api/themes/open/route");
    return POST(new Request("http://localhost/api/themes/open", { method: "POST", body: JSON.stringify(body) }));
  };
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getSession.mockResolvedValue({ user: { id: "u1" } });
    mocks.createChat.mockResolvedValue({ id: "c1" });
    mocks.checkRateLimit.mockResolvedValue({ allowed: true });
  });

  it("saves the request and the page in a new chat of the account", async () => {
    const response = await open({ theme: "auberge", values: full, locale: "fr" });
    expect(await response.json()).toEqual({ chatId: "c1" });
    expect(mocks.createChat).toHaveBeenCalledWith("u1", "Chez Léa");
    const expected = themeConversation(THEMES.find(({ id }) => id === "auberge")!, full, "fr");
    expect(mocks.saveMessage.mock.calls.map(([message]) => message)).toEqual([
      { chatId: "c1", role: "user", content: expected.request },
      { chatId: "c1", role: "assistant", content: expected.answer },
    ]);
  });
  it("leaves no empty chat when the site cannot be saved", async () => {
    mocks.saveMessage.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error("down"));
    mocks.deleteChatByUserId.mockResolvedValue(true);
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await open({ theme: "auberge", values: full, locale: "fr" })).status).toBe(500);
    expect(mocks.deleteChatByUserId.mock.calls).toEqual([["c1", "u1"]]);
    expect(log).toHaveBeenCalledWith("[themes/open] not opened:", "Error: down");
    log.mockRestore();
  });
  it.each([
    [401, () => mocks.getSession.mockResolvedValue(null), { theme: "auberge", values: full }],
    [400, () => undefined, { theme: "nope", values: full }],
    [400, () => undefined, { theme: "auberge", values: { ...full, name: "" } }],
    [429, () => mocks.checkRateLimit.mockResolvedValue({ allowed: false, retryAfterSeconds: 60 }), { theme: "auberge", values: full }],
  ])("saves nothing: %s", async (status, prepare, body) => {
    prepare();
    expect((await open(body)).status).toBe(status);
    expect(mocks.createChat).not.toHaveBeenCalled();
    expect(mocks.saveMessage).not.toHaveBeenCalled();
  });
});
