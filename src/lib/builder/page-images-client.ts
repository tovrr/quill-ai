import {
  MAX_EMBEDDED_CHARS,
  PAGE_IMAGE_TYPES,
  isThemePhoto,
  pageImageDataUrl,
  pageImagesToLoad,
  replacePageImages,
  type PageImage,
} from "@/lib/builder/page-images";

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

async function loadImage(address: string): Promise<PageImage> {
  try {
    const res = await fetch(address);
    const mediaType = res.headers.get("Content-Type")?.split(";")[0] ?? "";
    if (!res.ok || !PAGE_IMAGE_TYPES[mediaType]) return "unavailable";
    return { mediaType, base64: toBase64(new Uint8Array(await res.arrayBuffer())) };
  } catch {
    return "unavailable";
  }
}

/**
 * Puts the images of the conversation in the text, read with the user's own session. `chatId` is null
 * for a saved page whose conversation was deleted, and undefined when there is no saved conversation.
 */
export async function embedPageImages(text: string, chatId: string | null | undefined): Promise<string> {
  const { saved, themePhotos } = pageImagesToLoad(text);
  if (saved.length + themePhotos.length === 0) return text;
  const urls = new Map<string, string>();
  await Promise.all(
    [...saved, ...themePhotos].map(async (id) => {
      const address = isThemePhoto(id) ? `/theme-photos/${id}` : chatId ? `/api/files/${id}?chat=${encodeURIComponent(chatId)}` : null;
      urls.set(id, pageImageDataUrl(address ? await loadImage(address) : chatId === null ? "deleted" : "unavailable"));
    }),
  );
  const unavailable = pageImageDataUrl("unavailable");
  let room = MAX_EMBEDDED_CHARS;
  return replacePageImages(text, (id) => {
    const url = urls.get(id) ?? unavailable;
    if (url.length > room) return unavailable;
    room -= url.length;
    return url;
  });
}
