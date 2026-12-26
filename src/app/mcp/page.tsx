"use client";

import { useCallback, useEffect, useState } from "react";
import { WrenchScrewdriverIcon } from "@heroicons/react/24/outline";
import { ComingSoonPage } from "@/components/layout/ComingSoonPage";
import { useT } from "@/components/LocaleProvider";
import { SavedMcpServers } from "@/components/settings/SavedMcpServers";
import { loadSavedServers, type SavedServersResult } from "@/lib/extensions/saved-mcp-servers";

/**
 * The chat does not use the tools of MCP servers yet, so the page adds and connects none.
 * Servers saved before stay listed: their owner must be able to remove them, with the saved token.
 */
export default function McpPage() {
  const t = useT();
  const [result, setResult] = useState<SavedServersResult | null>(null);

  const load = useCallback(() => {
    void loadSavedServers().then(setResult);
  }, []);

  useEffect(load, [load]);

  function forget(id: string) {
    setResult((current) =>
      current?.status === "loaded"
        ? { ...current, servers: current.servers.filter((server) => server.id !== id) }
        : current,
    );
  }

  return (
    <ComingSoonPage
      title={t("MCP Catalog")}
      icon={WrenchScrewdriverIcon}
      heading={t("The MCP catalog is coming soon")}
      text={t("You will connect MCP servers here to give Nirlo new tools.")}
    >
      <SavedMcpServers result={result} onRetry={load} onRemoved={forget} />
    </ComingSoonPage>
  );
}
