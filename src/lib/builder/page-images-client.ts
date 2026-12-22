import {
  MAX_PAGE_IMAGES,
  PAGE_IMAGE_TYPES,
  findPageImageIds,
  pageImageDataUrl,
  replacePageImages,
  type PageImage,
} from "@/lib/builder/page-images";

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

async function loadImage(id: string, chatId: string): Promise<PageImage> {
  try {
    const res = await fetch(`/api/files/${id}?chat=${encodeURIComponent(chatId)}`);
    if (res.status === 404) return "deleted";
    const mediaType = res.headers.get("Content-Type")?.split(";")[0] ?? "";
    if (!res.ok || !PAGE_IMAGE_TYPES[mediaType]) return "unavailable";
    return { mediaType, base64: toBase64(new Uint8Array(await res.arrayBuffer())) };
  } catch {
    return "unavailable";
  }
}

/** Puts the images of the conversation in the text, read with the user's own session. */
export async function embedPageImages(text: string, chatId: string | null | undefined): Promise<string> {
  const ids = findPageImageIds(text);
  if (ids.length === 0) return text;
  const images = new Map<string, PageImage>();
  await Promise.all(
    ids.slice(0, MAX_PAGE_IMAGES).map(async (id) => {
      // A saved page outlives its conversation, whose images are gone.
      images.set(id, chatId ? await loadImage(id, chatId) : "deleted");
    }),
  );
  return replacePageImages(text, (id) => pageImageDataUrl(images.get(id)));
}
