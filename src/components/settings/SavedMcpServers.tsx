"use client";

import { useState } from "react";
import Link from "next/link";
import { useT } from "@/components/LocaleProvider";
import { Button } from "@/components/ui/button";
import { removeSavedServer, type SavedMcpServer, type SavedServersResult } from "@/lib/extensions/saved-mcp-servers";

interface SavedMcpServersProps {
  /** `null` while the servers load. */
  result: SavedServersResult | null;
  onRetry: () => void;
  onRemoved: (id: string) => void;
}

export function SavedMcpServers({ result, onRetry, onRemoved }: SavedMcpServersProps) {
  const t = useT();
  if (!result) return null;

  if (result.status === "signed-out") {
    return (
      <Link href="/login?callbackUrl=/mcp" className="text-sm text-quill-muted underline hover:text-quill-text">
        {t("Sign in")}
      </Link>
    );
  }

  if (result.status === "failed") {
    return (
      <div role="alert" className="mt-3 flex flex-col items-center gap-3">
        <p className="max-w-sm text-sm text-quill-red">
          {t("Something went wrong. Check your connection and try again.")}
        </p>
        <Button type="button" variant="outline" size="sm" onClick={onRetry}>
          {t("Try again")}
        </Button>
      </div>
    );
  }

  return result.servers.length > 0 ? <ServerList servers={result.servers} onRemoved={onRemoved} /> : null;
}

function ServerList({ servers, onRemoved }: { servers: SavedMcpServer[]; onRemoved: (id: string) => void }) {
  const t = useT();
  const [removing, setRemoving] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  async function remove(id: string) {
    setRemoving(id);
    setFailed(false);
    const outcome = await removeSavedServer(id, () => confirm(t("Remove this MCP server?")));
    setRemoving(null);
    if (outcome === "removed") onRemoved(id);
    if (outcome === "failed") setFailed(true);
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
