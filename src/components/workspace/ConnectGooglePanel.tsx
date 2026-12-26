import { FolderIcon } from "@heroicons/react/24/outline";
import { useT } from "@/components/LocaleProvider";
import { Button } from "@/components/ui/button";
import type { Message } from "@/lib/i18n/translate";
import type { GoogleReconnectReason } from "@/lib/integrations/google-scopes";

const REASON_TEXT: Record<GoogleReconnectReason, Message> = {
  "old-access":
    "Nirlo no longer asks to read your whole Drive. Connect again to continue with the reduced access.",
  "drive-missing":
    "Nirlo did not get access to the Drive files it creates. Connect again and leave the Drive box ticked.",
};

/** Shown on the Workspace page when there is no usable Google connection. */
export function ConnectGooglePanel({
  reconnect,
  disconnecting,
  onDisconnect,
}: {
  /** Why the stored connection cannot be used; left out when there is none. */
  reconnect?: GoogleReconnectReason;
  disconnecting: boolean;
  onDisconnect: () => void;
}) {
  const t = useT();
  return (
    <div className="flex flex-col items-center justify-center h-full gap-6 px-6 py-12 text-center max-w-md mx-auto">
      <div className="rounded-full bg-quill-surface border border-quill-border p-5">
        <FolderIcon className="h-10 w-10 text-quill-accent" />
      </div>
      <div>
        <h2 className="text-base font-semibold">
          {reconnect ? t("Reconnect Google Workspace") : t("Connect Google Workspace")}
        </h2>
        {reconnect && <p className="text-sm mt-2">{t(REASON_TEXT[reconnect])}</p>}
        <p className="text-sm text-quill-muted mt-2">
          {t("Create and edit Google Docs and folders from Nirlo, and see your upcoming Calendar events. In your Drive, Nirlo only sees the files it created.")}
        </p>
      </div>
      <a
        href="/api/google/auth"
        className="inline-flex items-center gap-2 rounded-lg bg-quill-accent px-5 py-2.5 text-sm font-medium text-white hover:opacity-90 transition-opacity"
      >
        {t("Connect Google Account")}
      </a>
      {reconnect ? (
        <Button type="button" variant="ghost" size="sm" onClick={onDisconnect} disabled={disconnecting}>
          {disconnecting ? t("Disconnecting…") : t("Disconnect")}
        </Button>
      ) : (
        <p className="text-xs text-quill-muted">{t("You can disconnect at any time from this page.")}</p>
      )}
    </div>
  );
}
