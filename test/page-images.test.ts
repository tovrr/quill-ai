import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import JSZip from "jszip";
import sharp from "sharp";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  userId: "user-1" as string | null,
  listChatImages: vi.fn(),
  getChatFiles: vi.fn(),
  getChatById: vi.fn(),
  publish: vi.fn(),
  sandbox: vi.fn(),
}));

vi.mock("@/lib/data/db-helpers", () => ({
  listChatImages: mocks.listChatImages,
  getChatFiles: mocks.getChatFiles,
  getChatById: mocks.getChatById,
  getGithubConnectionByUserId: async () => ({ accessToken: "test" }),
  getGithubRepoSelectionsByUserId: async () => [{ repoId: "r1", repoFullName: "a/b", defaultBranch: "main" }],
}));
vi.mock("@/lib/integrations/github-app", () => ({ publishFilesAsPullRequest: mocks.publish }));
vi.mock("@/lib/data/audit-log", () => ({ logAuditEvent: vi.fn() }));
vi.mock("@/lib/execution/service", () => ({
  previewProjectKey: () => undefined,
  createPreviewSandbox: mocks.sandbox,
  isPreviewSandboxAvailable: () => true,
  E2B_PREVIEW_TEMPLATES: { "nextjs-bundle": "next" },
}));
vi.mock("@/lib/auth/server", () => ({
  auth: { api: { getSession: async () => (mocks.userId ? { user: { id: mocks.userId } } : null) } },
}));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));

import { MAX_EMBEDDED_CHARS, findPageImageIds, pageImageDataUrl } from "@/lib/builder/page-images";
import { embedPageImages } from "@/lib/builder/page-images-client";
import { extractPageImages, withPageImagesPrompt } from "@/lib/builder/page-images-server";
import { prepareAttachments } from "@/lib/chat/attachments";
import { extractModelMessages } from "@/lib/chat/request-utils";
import { POST as zipPOST } from "@/app/api/export/zip/route";
import { POST as publishPOST } from "@/app/api/github/publish/route";
import { POST as sandboxPOST } from "@/app/api/sandbox/preview/route";

const uuid = (n: number) => `${String(n).padStart(8, "0")}-1111-4111-8111-111111111111`;
const GENERATED = `img-${uuid(1)}`;
const ATTACHED = uuid(2);
const GONE = uuid(3);
const BYTES = Buffer.from([137, 80, 78, 71, 0, 255]);
const DELETED = pageImageDataUrl("deleted");
const UNAVAILABLE = pageImageDataUrl("unavailable");

const post = (path: string, body: object) =>
  new NextRequest(`http://localhost${path}`, { method: "POST", body: JSON.stringify(body) });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.userId = "user-1";
  for (const level of ["info", "log", "warn"] as const) vi.spyOn(console, level).mockImplementation(() => {});
  mocks.getChatFiles.mockImplementation(async ({ ids }: { ids: string[] }) =>
    [
      { id: GENERATED, mediaType: "image/png", dataBase64: BYTES.toString("base64") },
      { id: ATTACHED, mediaType: "image/jpeg", dataBase64: BYTES.toString("base64") },
    ].filter((row) => ids.includes(row.id)),
  );
  mocks.getChatById.mockResolvedValue({ id: "chat-1" });
  mocks.publish.mockResolvedValue({ ok: true, branch: "b", prUrl: "u", prNumber: 1 });
  mocks.sandbox.mockResolvedValue({ ok: true, sbxId: "s", previewUrl: "p" });
});
afterEach(() => vi.unstubAllGlobals());

describe("references in a page", () => {
  it("finds saved images once each, and nothing that only looks like one", () => {
    const html = `<img src="/api/files/${GENERATED}"><div style="background:url(/api/files/${ATTACHED})"></div>
      <img src='https://nirlo.app/api/files/${GENERATED}'>`;
    expect(findPageImageIds(html)).toEqual([GENERATED, ATTACHED]);
    expect(findPageImageIds("fetch('/api/files/download-all-reports'); `/api/files/${id}`")).toEqual([]);
  });
});

describe("preview: the app puts the images in the page", () => {
  const stubFetch = (handler: (url: string) => Response) => {
    const fetchMock = vi.fn(async (url: string) => handler(url));
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  };
  const png = () => new Response(BYTES, { headers: { "Content-Type": "image/png" } });

  it("replaces each address by the image, read for this conversation only", async () => {
    const fetchMock = stubFetch(png);
    const page = await embedPageImages(`<img src="/api/files/${GENERATED}"><i>/api/files/${GENERATED}</i>`, "chat-1");
    const dataUrl = `data:image/png;base64,${BYTES.toString("base64")}`;
    expect(page).toBe(`<img src="${dataUrl}"><i>${dataUrl}</i>`);
    expect(fetchMock.mock.calls).toEqual([[`/api/files/${GENERATED}?chat=chat-1`]]);
  });

  it("does nothing, and asks nothing, for a page without images", async () => {
    const fetchMock = stubFetch(png);
    expect(await embedPageImages("<h1>Hi</h1>", "chat-1")).toBe("<h1>Hi</h1>");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("puts the photos of a trade theme in the page, without a conversation", async () => {
    const fetchMock = stubFetch(() => new Response(BYTES, { headers: { "Content-Type": "image/jpeg" } }));
    const dataUrl = `data:image/jpeg;base64,${BYTES.toString("base64")}`;
    for (const chatId of [undefined, null, "chat-1"]) {
      expect(await embedPageImages('<img src="/theme-photos/circuit-hero.jpg">', chatId)).toBe(`<img src="${dataUrl}">`);
      expect(fetchMock).toHaveBeenLastCalledWith("/theme-photos/circuit-hero.jpg");
    }
  });

  it("says that an image was deleted only when its conversation was", async () => {
    const fetchMock = stubFetch(() => new Response(null, { status: 404 }));
    expect(await embedPageImages(`/api/files/${GONE}`, "chat-1")).toBe(UNAVAILABLE);
    fetchMock.mockClear();
    expect(await embedPageImages(`/api/files/${GONE}`, undefined)).toBe(UNAVAILABLE);
    expect(await embedPageImages(`/api/files/${GONE}`, null)).toBe(DELETED);
    expect(fetchMock).not.toHaveBeenCalled();
    for (const url of [DELETED, UNAVAILABLE]) {
      const { format, width, height } = await sharp(Buffer.from(url.split(",")[1], "base64")).metadata();
      expect({ format, width, height }).toEqual({ format: "png", width: 400, height: 300 });
    }
    expect(DELETED).not.toBe(UNAVAILABLE);
  });

  it("refuses other formats, SVG included, and more than 10 images", async () => {
    stubFetch(() => new Response("<svg/>", { headers: { "Content-Type": "image/svg+xml" } }));
    expect(await embedPageImages(`/api/files/${ATTACHED}`, "chat-1")).toBe(UNAVAILABLE);
    const fetchMock = stubFetch(png);
    const page = await embedPageImages(Array.from({ length: 11 }, (_, n) => `/api/files/${uuid(n)}`).join("\n"), "chat-1");
    expect(fetchMock).toHaveBeenCalledTimes(10);
    expect(page.split("\n")[10]).toBe(UNAVAILABLE);
  });

  it("bounds the size of the page once the images are in it", async () => {
    stubFetch(() => new Response(new Uint8Array(6_000_000), { headers: { "Content-Type": "image/png" } }));
    const page = await embedPageImages(Array(10).fill(`/api/files/${ATTACHED}`).join("\n"), "chat-1");
    const shown = page.split("\n").map((url) => url !== UNAVAILABLE);
    expect(shown).toEqual([...Array(6).fill(true), ...Array(4).fill(false)]);
    expect(page.length).toBeLessThan(MAX_EMBEDDED_CHARS + 10 * (UNAVAILABLE.length + 1));
  });
});

describe("what the model is told", () => {
  it("lists the images by address and name, each name on one line", async () => {
    mocks.listChatImages.mockResolvedValue([
      { id: GENERATED, filename: "a red bicycle" },
      { id: ATTACHED, filename: 'logo\n- "x".png' },
      { id: GONE, filename: null },
    ]);
    const prompt = await withPageImagesPrompt("BASE", "chat-1");
    expect(prompt.startsWith("BASE\n\n")).toBe(true);
    expect(prompt).toContain(`- /api/files/${GENERATED} ("a red bicycle")`);
    expect(prompt.split("\n").filter((line) => line.startsWith("- "))).toHaveLength(3);
    expect(mocks.listChatImages).toHaveBeenCalledWith("chat-1", ["image/png", "image/jpeg", "image/webp", "image/gif"], 10);
  });

  it("changes nothing without images or when the list fails", async () => {
    mocks.listChatImages.mockResolvedValue([]);
    expect(await withPageImagesPrompt("BASE", "chat-1")).toBe("BASE");
    mocks.listChatImages.mockRejectedValue(new Error("db down"));
    expect(await withPageImagesPrompt("BASE", "chat-1")).toBe("BASE");
  });

  it("names an attachment of a reopened conversation instead of sending an address it cannot open", async () => {
    const file = { type: "file", mediaType: "image/png", filename: "logo.png", url: `/api/files/${ATTACHED}` };
    const { body } = await prepareAttachments({ messages: [{ role: "user", parts: [file, { type: "text", text: "use it" }] }] }, null);
    const messages = await extractModelMessages(body);
    expect(messages[0].content).toEqual([
      { type: "text", text: `[Attached earlier: logo.png (image/png), /api/files/${ATTACHED}]` },
      { type: "text", text: "[The content of logo.png is not available to you. If the user asks about it, say so and ask them to attach it again.]" },
      { type: "text", text: "use it" },
    ]);
  });
});

describe("exports", () => {
  const code = `<img src="/api/files/${GENERATED}"><img src="/api/files/${ATTACHED}"><img src="/api/files/${GONE}">`;
  const unzip = async (body: object) => {
    const res = await zipPOST(post("/api/export/zip", { artifactTitle: "t", ...body }));
    expect(res.status).toBe(200);
    return JSZip.loadAsync(await res.arrayBuffer());
  };

  it("puts real files beside a page in the ZIP, with local links", async () => {
    const zip = await unzip({ artifactType: "page", files: { "index.html": code }, chatId: "chat-1" });
    expect(await zip.file("index.html")?.async("string")).toBe(
      `<img src="images/nirlo-00000001.png"><img src="images/nirlo-00000002.jpg"><img src="images/nirlo-unavailable.png">`,
    );
    expect(await zip.file("images/nirlo-unavailable.png")?.async("base64")).toBe(UNAVAILABLE.split(",")[1]);
    expect(await zip.file("images/nirlo-00000001.png")?.async("nodebuffer")).toEqual(BYTES);
    expect(mocks.getChatFiles).toHaveBeenCalledWith({ userId: "user-1", chatId: "chat-1", ids: [GENERATED, ATTACHED, GONE] });
  });

  it("puts them in public/ for an app", async () => {
    const zip = await unzip({ artifactType: "nextjs-bundle", files: { "app/page.tsx": code }, chatId: "chat-1" });
    expect(await zip.file("app/page.tsx")?.async("string")).toContain('src="/images/nirlo-00000001.png"');
    expect(await zip.file("public/images/nirlo-00000002.jpg")?.async("nodebuffer")).toEqual(BYTES);
  });

  it("gives no image to a signed-out visitor, and still exports the files", async () => {
    mocks.userId = null;
    const zip = await unzip({ artifactType: "page", files: { "index.html": code }, chatId: "chat-1" });
    expect(await zip.file("index.html")?.async("string")).toBe('<img src="images/nirlo-unavailable.png">'.repeat(3));
    expect(mocks.getChatFiles).not.toHaveBeenCalled();
  });

  it("says that the images were deleted when the conversation is gone", async () => {
    mocks.getChatFiles.mockResolvedValue([]);
    mocks.getChatById.mockResolvedValue(undefined);
    const zip = await unzip({ artifactType: "page", files: { "index.html": code }, chatId: "chat-1" });
    expect(await zip.file("index.html")?.async("string")).toBe('<img src="images/nirlo-deleted.png">'.repeat(3));
    expect(await zip.file("images/nirlo-deleted.png")?.async("base64")).toBe(DELETED.split(",")[1]);
  });

  it.each([true, false])("writes each image once and never makes the text longer (app: %o)", async (isApp) => {
    const repeated = code.repeat(50);
    const { files, images } = await extractPageImages({ "a.html": repeated, "b.html": code }, { userId: "user-1", chatId: "chat-1", isApp });
    expect(files["a.html"].length).toBeLessThan(repeated.length);
    expect(Object.keys(images)).toHaveLength(3);
  });

  it("adds them to the GitHub pull request", async () => {
    await publishPOST(post("/api/github/publish", { repoId: "r1", files: { "app/page.tsx": code }, chatId: "chat-1" }));
    const files = mocks.publish.mock.calls[0][4];
    expect(files["app/page.tsx"]).toContain('src="/images/nirlo-00000001.png"');
    expect(files["public/images/nirlo-00000001.png"]).toEqual(BYTES);
  });

  it("gives them to the live preview as files", async () => {
    await sandboxPOST(post("/api/sandbox/preview", { artifactType: "nextjs-bundle", files: { "app/page.tsx": code }, chatId: "chat-1" }));
    const { files, images } = mocks.sandbox.mock.calls[0][0];
    expect(files["app/page.tsx"]).toContain('src="/images/nirlo-00000001.png"');
    expect(images["public/images/nirlo-00000001.png"]).toEqual(BYTES);
  });
});
