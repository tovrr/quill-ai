/**
 * The model behind /api/generate-image. Google shut the Imagen 4 models down on 2026-08-17, and
 * @ai-sdk/google 4 refuses any image model whose id does not start with `gemini-`.
 */
export const IMAGE_MODEL_ID = "gemini-nano-banana-3";
