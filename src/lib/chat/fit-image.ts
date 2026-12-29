import { errorForLog } from "@/lib/observability/error-reporting";
import { MAX_GENERATED_IMAGE_BYTES } from "@/lib/chat/generated-images";

type EncodedImage = { mediaType: string; base64: string };

const STEPS = [
  { side: undefined, quality: 90 },
  { side: undefined, quality: 70 },
  { side: 1024, quality: 70 },
  { side: 768, quality: 50 },
] as const;

/**
 * Returns the image as is when its base64 text fits in one response, else a WebP copy that does:
 * lower quality first, then a smaller size. Null when it cannot be made to fit.
 */
export async function fitImageForResponse(image: EncodedImage): Promise<EncodedImage | null> {
  if (image.base64.length <= MAX_GENERATED_IMAGE_BYTES) return { mediaType: image.mediaType, base64: image.base64 };
  try {
    const { default: sharp } = await import("sharp");
    const original = Buffer.from(image.base64, "base64");
    for (const { side, quality } of STEPS) {
      const picture = side
        ? sharp(original).resize({ width: side, height: side, fit: "inside", withoutEnlargement: true })
        : sharp(original);
      const base64 = (await picture.webp({ quality }).toBuffer()).toString("base64");
      if (base64.length <= MAX_GENERATED_IMAGE_BYTES) return { mediaType: "image/webp", base64 };
    }
  } catch (error) {
    console.error("[generate-image] could not recompress the image:", errorForLog(error));
  }
  return null;
}
