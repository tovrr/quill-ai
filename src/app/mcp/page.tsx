"use client";

import { useEffect, useState } from "react";
import { WrenchScrewdriverIcon } from "@heroicons/react/24/outline";
import { ComingSoonPage } from "@/components/layout/ComingSoonPage";
import { useT } from "@/components/LocaleProvider";
import { SavedMcpServers, type SavedMcpServer } from "@/components/settings/SavedMcpServers";

/**
 * The chat does not use the tools of MCP servers yet, so the page adds and connects none.
 * Servers saved before stay listed: their owner must be able to remove them, with the saved token.
 */
export default function McpPage() {
  const t = useT();
  const [servers, setServers] = useState<SavedMcpServer[]>([]);

  useEffect(() => {
    fetch("/api/mcp/servers")
      .then((res) => (res.ok ? res.json() : { servers: [] }))
      .then((body: { servers?: SavedMcpServer[] }) => setServers(body.servers ?? []))
      .catch(() => {});
  }, []);

  return (
    <ComingSoonPage
      title={t("MCP Catalog")}
      icon={WrenchScrewdriverIcon}
      heading={t("The MCP catalog is coming soon")}
      text={t("You will connect MCP servers here to give Nirlo new tools.")}
    >
      <SavedMcpServers
        servers={servers}
        onRemoved={(id) => setServers((current) => current.filter((server) => server.id !== id))}
      />
    </ComingSoonPage>
  );
}
