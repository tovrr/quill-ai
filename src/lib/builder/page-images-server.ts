import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { errorForLog } from "@/lib/observability/error-reporting";
import {
  MAX_PAGE_IMAGES,
  PAGE_IMAGE_TYPES,
  buildPageImagesPrompt,
  isThemePhoto,
  pageImageDataUrl,
  pageImagesToLoad,
  replacePageImages,
  type PageImage,
} from "@/lib/builder/page-images";
import { getChatById, getChatFiles, listChatImages } from "@/lib/data/db-helpers";
import { sanitizeForPrompt } from "@/lib/prompt-sanitizer";

const MAX_NAME_CHARS = 120;

type Files = Record<string, string>;
type Owner = { userId?: string; chatId?: unknown };

/** Adds the conversation's images to the builder's system prompt. Never fails a build. */
export async function withPageImagesPrompt(systemPrompt: string, chatId: string): Promise<string> {
  try {
    const images = await listChatImages(chatId, Object.keys(PAGE_IMAGE_TYPES), MAX_PAGE_IMAGES);
    const prompt = buildPageImagesPrompt(
      images.map((image) => ({
        id: image.id,
        name: sanitizeForPrompt(image.filename ?? "image").replace(/\s+/g, " ").trim().slice(0, MAX_NAME_CHARS),
      })),
    );
    return prompt ? `${systemPrompt}\n\n${prompt}` : systemPrompt;
  } catch (error) {
    console.warn("[builder] could not list the images of the conversation:", errorForLog(error));
    return systemPrompt;
  }
}

type LoadedImage = Exclude<PageImage, string>;

/** The images that can be shown, and the reason for the others. */
async function loadImages(files: Files, { userId, chatId }: Owner) {
  const { saved: ids, themePhotos } = pageImagesToLoad(Object.values(files).join("\n"));
  const images = new Map<string, LoadedImage>();
  let missing: "deleted" | "unavailable" = "unavailable";
  await Promise.all(
    themePhotos.map(async (name) => {
      // The literal folder makes the build ship it with the routes. An unknown name shows the placeholder.
      const photo = await readFile(join(process.cwd(), "public/theme-photos", name)).catch(() => null);
      if (photo) images.set(name, { mediaType: "image/jpeg", base64: photo.toString("base64") });
    }),
  );
  if (ids.length === 0 || !userId || typeof chatId !== "string") return { images, missing };

  const rows = await getChatFiles({ userId, chatId, ids });
  for (const row of rows) {
    if (PAGE_IMAGE_TYPES[row.mediaType]) images.set(row.id, { mediaType: row.mediaType, base64: row.dataBase64 });
  }
  // Images are only deleted with their conversation.
  if (rows.length === 0 && !(await getChatById(chatId))) missing = "deleted";
  return { images, missing };
}

/**
 * For an export or a live preview: the images become files of the project. Apps serve them from
 * public/, a lone page has them in a folder beside it. Each image is written once, and the address
 * of a file is shorter than the reference it replaces, so the text of the project never grows.
 */
export async function extractPageImages(
  files: Files,
  owner: Owner & { isApp: boolean },
): Promise<{ files: Files; images: Record<string, Buffer> }> {
  const { images: loaded, missing } = await loadImages(files, owner);
  const images: Record<string, Buffer> = {};
  const addFile = (name: string, base64: string) => {
    const path = `images/nirlo-${name}`;
    images[owner.isApp ? `public/${path}` : path] ??= Buffer.from(base64, "base64");
    return owner.isApp ? `/${path}` : path;
  };
  const address = (id: string) => {
    const image = loaded.get(id);
    if (!image) return addFile(`${missing}.png`, pageImageDataUrl(missing).split(",")[1]);
    if (isThemePhoto(id)) return addFile(id, image.base64);
    // Named after the id, so it cannot replace a file that a repository already has.
    return addFile(`${id.replace("img-", "").slice(0, 8)}.${PAGE_IMAGE_TYPES[image.mediaType]}`, image.base64);
  };
  const pageFiles = Object.fromEntries(
    Object.entries(files).map(([path, content]) => [
      path,
      typeof content === "string" ? replacePageImages(content, address) : content,
    ]),
  );
  return { files: pageFiles, images };
}
