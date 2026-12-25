"use client";

import { useState } from "react";
import { useT } from "@/components/LocaleProvider";
import { Button } from "@/components/ui/button";

export interface SavedMcpServer {
  id: string;
  name: string;
  url: string;
}

interface SavedMcpServersProps {
  servers: SavedMcpServer[];
  onRemoved: (id: string) => void;
}

export function SavedMcpServers({ servers, onRemoved }: SavedMcpServersProps) {
  const t = useT();
  const [removing, setRemoving] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  if (servers.length === 0) return null;

  async function remove(id: string) {
    if (!confirm(t("Remove this MCP server?"))) return;
    setRemoving(id);
    setFailed(false);
    try {
      const res = await fetch(`/api/mcp/servers/${id}`, { method: "DELETE" });
      // 404: already removed, from another tab for example.
      if (res.ok || res.status === 404) onRemoved(id);
      else setFailed(true);
    } catch {
      setFailed(true);
    } finally {
      setRemoving(null);
    }
  }

  return (
    <section className="mt-6 w-full max-w-md text-left">
      <h3 className="text-sm font-medium">{t("Your saved servers")}</h3>
      <p className="mt-1 text-xs text-quill-muted">
        {t("Nirlo does not use them yet. Removing a server also deletes its saved access.")}
      </p>
      <ul className="mt-3 divide-y divide-quill-border rounded-xl border border-quill-border bg-quill-surface">
        {servers.map((server) => (
          <li key={server.id} className="flex items-center gap-3 px-4 py-3">
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium">{server.name}</p>
              <p className="truncate text-xs text-quill-muted">{server.url}</p>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={removing === server.id}
              onClick={() => remove(server.id)}
            >
              {t("Remove")}
            </Button>
          </li>
        ))}
      </ul>
      {failed && (
        <p role="alert" className="mt-2 text-xs text-quill-red">
          {t("The server could not be removed. Try again.")}
        </p>
      )}
    </section>
  );
}
