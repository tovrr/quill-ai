import {
  MAX_PAGE_IMAGES,
  PAGE_IMAGE_TYPES,
  buildPageImagesPrompt,
  findPageImageIds,
  pageImageDataUrl,
  replacePageImages,
  type PageImage,
} from "@/lib/builder/page-images";
import { getChatImages, listChatImages } from "@/lib/data/db-helpers";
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
    console.warn("[builder] could not list the images of the conversation:", error);
    return systemPrompt;
  }
}

async function loadImages(files: Files, { userId, chatId }: Owner): Promise<Map<string, PageImage>> {
  const all = findPageImageIds(Object.values(files).join("\n"));
  const ids = all.slice(0, MAX_PAGE_IMAGES);
  const images = new Map<string, PageImage>(ids.map((id) => [id, "deleted"]));
  if (ids.length === 0 || !userId || typeof chatId !== "string") return images;
  for (const row of await getChatImages({ userId, chatId, ids })) {
    images.set(row.id, PAGE_IMAGE_TYPES[row.mediaType] ? { mediaType: row.mediaType, base64: row.dataBase64 } : "unavailable");
  }
  return images;
}

const mapFiles = (files: Files, address: (id: string) => string): Files =>
  Object.fromEntries(
    Object.entries(files).map(([path, content]) => [path, typeof content === "string" ? replacePageImages(content, address) : content]),
  );

/** For a project that runs elsewhere and takes text files only: the images are put in the code. */
export async function inlinePageImages(files: Files, owner: Owner): Promise<Files> {
  const images = await loadImages(files, owner);
  return mapFiles(files, (id) => pageImageDataUrl(images.get(id)));
}

/**
 * For an export: the images become files of the project. Apps serve them from public/, a lone page
 * has them in a folder beside it.
 */
export async function extractPageImages(
  files: Files,
  owner: Owner & { isApp: boolean },
): Promise<{ files: Files; images: Record<string, Buffer> }> {
  const loaded = await loadImages(files, owner);
  const images: Record<string, Buffer> = {};
  const addresses = new Map<string, string>();
  for (const [id, image] of loaded) {
    if (typeof image === "string") continue;
    // Named after the id, so it cannot replace a file that a repository already has.
    const name = `images/nirlo-${id.replace("img-", "").slice(0, 8)}.${PAGE_IMAGE_TYPES[image.mediaType]}`;
    images[owner.isApp ? `public/${name}` : name] = Buffer.from(image.base64, "base64");
    addresses.set(id, owner.isApp ? `/${name}` : name);
  }
  return { files: mapFiles(files, (id) => addresses.get(id) ?? pageImageDataUrl(loaded.get(id))), images };
}
