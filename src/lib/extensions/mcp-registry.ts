export type McpRegistryEntry = {
  id: string;
  name: string;
  url: string;
  description: string;
  category: "development" | "productivity" | "communication" | "data";
  authType: "none" | "bearer" | "basic";
  trust: "official" | "community";
  tags: string[];
};

// Curated seed list for Registry V1. Each URL is the vendor's documented Streamable HTTP endpoint.
export const MCP_REGISTRY: McpRegistryEntry[] = [
  {
    id: "github-official",
    name: "GitHub MCP",
    url: "https://api.githubcopilot.com/mcp/",
    description: "Search repositories, issues, and pull requests.",
    category: "development",
    authType: "bearer",
    trust: "official",
    tags: ["github", "issues", "pull-requests", "code"],
  },
  {
    id: "slack-official",
    name: "Slack MCP",
    url: "https://mcp.slack.com/mcp",
    description: "Read channel context and post messages to Slack.",
    category: "communication",
    authType: "bearer",
    trust: "official",
    tags: ["slack", "chatops", "communication"],
  },
  {
    id: "notion-community",
    name: "Notion MCP",
    url: "https://mcp.notion.com/mcp",
    description: "Browse and update Notion pages and databases.",
    category: "productivity",
    authType: "bearer",
    trust: "community",
    tags: ["notion", "docs", "knowledge-base"],
  },
  {
    id: "linear-community",
    name: "Linear MCP",
    url: "https://mcp.linear.app/mcp",
    description: "Create and triage Linear issues and cycles.",
    category: "productivity",
    authType: "bearer",
    trust: "community",
    tags: ["linear", "planning", "issues"],
  },
];

function containsQuery(entry: McpRegistryEntry, q: string): boolean {
  const haystack = [
    entry.name,
    entry.description,
    entry.url,
    entry.category,
    entry.authType,
    entry.trust,
    ...entry.tags,
  ]
    .join(" ")
    .toLowerCase();

  return haystack.includes(q.toLowerCase());
}

export function listRegistryEntries(args?: {
  q?: string;
  category?: McpRegistryEntry["category"] | "all";
  trust?: McpRegistryEntry["trust"] | "all";
}): McpRegistryEntry[] {
  const q = args?.q?.trim() ?? "";
  const category = args?.category ?? "all";
  const trust = args?.trust ?? "all";

  return MCP_REGISTRY.filter((entry) => {
    if (category !== "all" && entry.category !== category) return false;
    if (trust !== "all" && entry.trust !== trust) return false;
    if (q && !containsQuery(entry, q)) return false;
    return true;
  });
}
