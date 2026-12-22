import { IMAGE_FAILED_TEXT } from "@/lib/chat/generated-images";

/** The page's call to /api/generate-image. Throws with the text to show when there is no image. */
export async function requestGeneratedImage(input: {
  prompt: string;
  chatId: string;
}): Promise<{ text: string; warning?: string }> {
  const res = await fetch("/api/generate-image", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  // A crash or a platform limit answers with something other than JSON.
  const data = (await res.json().catch(() => null)) as { text?: string; warning?: string; error?: string } | null;
  if (!res.ok || !data?.text) throw new Error(data?.error ?? IMAGE_FAILED_TEXT);
  return { text: data.text, warning: data.warning };
}
