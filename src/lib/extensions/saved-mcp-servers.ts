export interface SavedMcpServer {
  id: string;
  name: string;
  url: string;
}

export type SavedServersResult =
  | { status: "loaded"; servers: SavedMcpServer[] }
  | { status: "signed-out" }
  | { status: "failed" };

/** A failed read is never "no servers": their owner would think there is nothing left to remove. */
export async function loadSavedServers(): Promise<SavedServersResult> {
  try {
    const res = await fetch("/api/mcp/servers", { cache: "no-store" });
    if (res.status === 401) return { status: "signed-out" };
    if (!res.ok) return { status: "failed" };
    const body = (await res.json()) as { servers?: SavedMcpServer[] };
    return Array.isArray(body?.servers) ? { status: "loaded", servers: body.servers } : { status: "failed" };
  } catch {
    return { status: "failed" };
  }
}

/** `ask` comes first: when the owner says no, nothing is sent. */
export async function removeSavedServer(id: string, ask: () => boolean): Promise<"removed" | "cancelled" | "failed"> {
  if (!ask()) return "cancelled";
  try {
    const res = await fetch(`/api/mcp/servers/${encodeURIComponent(id)}`, { method: "DELETE" });
    // 404: already removed, from another tab for example.
    return res.ok || res.status === 404 ? "removed" : "failed";
  } catch {
    return "failed";
  }
}
