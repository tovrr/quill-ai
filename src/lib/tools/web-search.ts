import { tool, jsonSchema } from "ai";
import { searchWeb, type WebSearchItem } from "@/lib/integrations/web-search";

/**
 * The `web_search` tool: the model searches the web when it needs to, instead of the
 * route searching once on the last user message and pasting the results in the system
 * prompt. Each result carries a number the answer cites as `[n](url)`.
 *
 * The tool is offered only when the user turned web search on for the request and every
 * gate passed (policy, sign-in, configuration, daily quota: see access-gates.ts and the
 * `webSearch` requirement in registry.ts). The daily quota counts requests, so the
 * searches of one request are capped here.
 */

export const WEB_SEARCH_DESCRIPTION =
  "Search the web for current or factual information the answer depends on. " +
  "Returns numbered sources (title, URL, snippet). Cite every source you rely on as [n](url), " +
  "and say so when the results do not answer the question.";

/** Searches one request may make. */
export const WEB_SEARCH_MAX_CALLS_PER_REQUEST = 3;
/** Results per search when WEB_SEARCH_MAX_RESULTS is not set or not a number. */
export const DEFAULT_WEB_SEARCH_RESULTS = 5;
/** Hard ceiling on results per search, whatever WEB_SEARCH_MAX_RESULTS says. */
export const MAX_WEB_SEARCH_RESULTS = 8;
const MAX_QUERY_CHARS = 300;

/**
 * Results per search allowed by WEB_SEARCH_MAX_RESULTS (.env.example), kept within
 * 1..MAX_WEB_SEARCH_RESULTS. It is both the default and the most the model may ask for.
 */
export function webSearchResultsLimit(value: string | undefined = process.env.WEB_SEARCH_MAX_RESULTS): number {
  const parsed = Math.floor(Number(value));
  if (value === undefined || value.trim() === "" || !Number.isFinite(parsed)) return DEFAULT_WEB_SEARCH_RESULTS;
  return Math.min(MAX_WEB_SEARCH_RESULTS, Math.max(1, parsed));
}

export const webSearchInputSchema = jsonSchema<{ query: string; maxResults?: number }>({
  type: "object",
  properties: {
    query: {
      type: "string",
      description: "The search query, as you would type it in a search engine.",
    },
    maxResults: {
      type: "number",
      description: `Number of results (1-${MAX_WEB_SEARCH_RESULTS}; the server sets the default and may cap it lower).`,
    },
  },
  required: ["query"],
});

export type WebSearchSource = {
  /** The number the answer cites: [n](url). Unique across the searches of a request. */
  id: number;
  title: string;
  url: string;
  snippet: string;
};

export type WebSearchToolOutput =
  | { ok: true; query: string; sources: WebSearchSource[]; citation: string }
  | { ok: false; query: string; error: string };

const CITATION_RULE = "Cite each source you use inline as [n](url), with n its id.";

/** Only http(s) links are passed on: a source is something the user can open. */
function isWebUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

/** Uses one unit of the daily search quota. `unavailable`: refused because the count could not be read. */
export type ChargeSearchQuota = () => Promise<{ allowed: boolean; unavailable?: boolean }>;

/**
 * Builds the tool for one request. `search` is injectable for tests. Source ids keep
 * counting across the searches of the request, so two searches never both have a [1].
 */
export function buildWebSearchTool(
  search: (query: string, max: number) => Promise<WebSearchItem[]> = searchWeb,
  options: { chargeQuota?: ChargeSearchQuota } = {},
) {
  let calls = 0;
  // Search that Quill turned on by itself is charged here, once, at the first real search.
  let quotaCheck: ReturnType<ChargeSearchQuota> | null = null;
  let nextId = 1;
  const seen = new Map<string, number>();

  return tool({
    description: WEB_SEARCH_DESCRIPTION,
    inputSchema: webSearchInputSchema,
    execute: async ({ query, maxResults }: { query: string; maxResults?: number }): Promise<WebSearchToolOutput> => {
      const q = typeof query === "string" ? query.trim().slice(0, MAX_QUERY_CHARS) : "";
      if (!q) return { ok: false, query: "", error: "Empty query." };

      if (calls >= WEB_SEARCH_MAX_CALLS_PER_REQUEST) {
        return {
          ok: false,
          query: q,
          error: `Search limit reached for this answer (${WEB_SEARCH_MAX_CALLS_PER_REQUEST}). Answer with the sources already found.`,
        };
      }
      calls += 1;

      if (options.chargeQuota) {
        quotaCheck ??= options.chargeQuota().catch(() => ({ allowed: false, unavailable: true }));
        const quota = await quotaCheck;
        if (!quota.allowed) {
          const reason = quota.unavailable ? "Web search could not answer just now." : "Daily web search limit reached.";
          return {
            ok: false,
            query: q,
            error: `${reason} Answer from what you know and say your facts may be out of date.`,
          };
        }
      }

      const limit = webSearchResultsLimit();
      const requested = Number.isFinite(Number(maxResults)) && maxResults !== undefined ? Math.floor(Number(maxResults)) : limit;
      const max = Math.min(limit, Math.max(1, requested));
      try {
        const items = await search(q, max);
        const sources: WebSearchSource[] = [];
        for (const item of items) {
          if (!isWebUrl(item.url)) continue;
          let id = seen.get(item.url);
          if (id === undefined) {
            id = nextId;
            nextId += 1;
            seen.set(item.url, id);
          }
          sources.push({ id, title: item.title, url: item.url, snippet: item.snippet });
        }
        if (sources.length === 0) {
          return { ok: false, query: q, error: "No results. Say that no live source was found." };
        }
        return { ok: true, query: q, sources, citation: CITATION_RULE };
      } catch {
        // The provider's message can hold request details: the model gets a plain reason.
        return { ok: false, query: q, error: "Web search is unavailable right now. Say that live sources could not be checked." };
      }
    },
  });
}

/** System prompt note for a request that has the tool. */
export const WEB_SEARCH_SYSTEM_NOTE = [
  "Web search is on for this message: use the web_search tool for anything current, factual or checkable, before you answer.",
  "Cite every source you rely on inline as [n](url), using the id and URL the tool returned, and end with a short Sources list.",
  "Never invent a URL or cite a source the tool did not return. If the search fails or finds nothing, say so.",
].join("\n");

/**
 * System prompt note when Quill turned search on by itself (a paid account whose message looks
 * like a research request): search only when the answer needs facts from outside the user's code.
 */
export const WEB_SEARCH_AUTO_SYSTEM_NOTE = [
  "Web search is available for this message through the web_search tool.",
  "Use it only when the answer needs current facts from outside the user's own code, files or conversation (products, versions, prices, companies, news); answer questions about the user's code without searching.",
  "When you search, cite every source you rely on inline as [n](url), using the id and URL the tool returned, and end with a short Sources list.",
  "Never invent a URL or cite a source the tool did not return. If the search fails or finds nothing, say so.",
].join("\n");
