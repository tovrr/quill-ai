/**
 * Images made by /api/generate-image are kept in `message_file` with the conversation they belong
 * to, and shown in the chat through a link to /api/files/<id>.
 *
 * The rows of an image request carry an id made by the server that starts with this prefix. It
 * tells generated images from attachments (for the cap below), and image requests from chat
 * messages (they have their own daily limit). A client cannot choose these ids.
 */
export const GENERATED_IMAGE_ID_PREFIX = "img-";

/** How many generated images an account can keep. Deleting a conversation frees its images. */
export const SAVED_IMAGE_LIMITS = { free: 50, pro: 500 } as const;

/**
 * A Vercel function cannot answer with more than 4.5 MB. This bounds the image /api/files serves,
 * and the base64 text (a third larger than the image) sent when an image could not be saved.
 */
export const MAX_GENERATED_IMAGE_BYTES = 4_400_000;

export const IMAGE_FAILED_TEXT = "Image generation failed. Please try again.";

export const IMAGE_NOT_SAVED_TEXT =
  "This image could not be saved. Download it now: it will be gone when you reload the page.";

export const IMAGE_TOO_LARGE_TEXT =
  "This image is too large to be saved or shown. Please try again with a simpler description.";

const MAX_CAPTION_CHARS = 300;
const CHAT_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;

export function newGeneratedImageRowId(): string {
  return `${GENERATED_IMAGE_ID_PREFIX}${crypto.randomUUID()}`;
}

export function isValidChatId(value: unknown): value is string {
  return typeof value === "string" && CHAT_ID_PATTERN.test(value);
}

export function savedImageLimitText(limit: number): string {
  return `You have reached your limit of ${limit} saved images. Delete a conversation that contains images to make room.`;
}

/** The chat shows an image only when it is alone on one line, with no bracket in its caption. */
export function generatedImageMarkdown(prompt: string, url: string): string {
  const caption = prompt.replace(/[[\]]/g, "").replace(/\s+/g, " ").trim().slice(0, MAX_CAPTION_CHARS);
  return `![${caption}](${url})`;
}
