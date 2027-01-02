/**
 * From 2027-01-12 Google charges Gemini 4 models 1.25 times the input price for a prompt of 4,096
 * tokens or more, because it writes it to its cache. That pays off only if the same start of prompt
 * comes back within about 5 minutes (read at 0.05 times the price).
 * https://aistudio.google.com/docs/caching, read on 2027-01-02.
 *
 * Only the models that have this charge: an older model may refuse the option. Gemini Helium is not
 * named on that page and is left alone.
 */
const CACHE_WRITE_CHARGED: ReadonlySet<string> = new Set(["google:gemini-4-hydrogen"]);

/** Call options for a prompt that is sent once: do not pay to keep it. Reads stay allowed. */
export function singleUsePromptOptions(provider: string, modelId: string) {
  if (!CACHE_WRITE_CHARGED.has(`${provider}:${modelId}`)) return {};
  return { providerOptions: { google: { cacheControl: { mode: "OFF" as const } } } };
}
