"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { LONG_DATE, useLocalDateTime } from "@/components/LocalDateTime";
import { useT } from "@/components/LocaleProvider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { MAX_AGENT_KEYS } from "@/lib/agent/key-limit";
import { copyText } from "@/lib/clipboard";

/** `created` and `lastUsed` are ISO dates. */
export type AgentKey = { id: string; label: string; created: string | null; lastUsed: string | null };

type Problem = "create" | "revoke" | "limit";

/** The keys an agent outside Nirlo signs in with: create, copy once, revoke. */
export function AgentKeys({ keys }: { keys: AgentKey[] }) {
  const t = useT();
  const router = useRouter();
  const localDateTime = useLocalDateTime();
  const [label, setLabel] = useState("");
  const [newKey, setNewKey] = useState<{ value: string; older: string[] } | null>(null);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);

  const create = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setProblem(null);
    setNewKey(null);
    setCopied(false);
    try {
      const response = await fetch("/api/user/api-key", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ label: label.trim() }),
      });
      if (response.ok) {
        setNewKey({ value: ((await response.json()) as { key: string }).key, older: keys.map((key) => key.id) });
        setLabel("");
        router.refresh();
      } else {
        setProblem(response.status === 409 ? "limit" : "create");
      }
    } catch {
      setProblem("create");
    }
    setBusy(false);
  };

  const revoke = async (key: AgentKey) => {
    if (!window.confirm(t("Revoke the key \"{name}\"? The agents that use it will be disconnected from Nirlo: they go on with their own permissions, even if you stopped them here.", { name: key.label }))) return;
    setBusy(true);
    setProblem(null);
    const response = await fetch(`/api/user/api-key?id=${encodeURIComponent(key.id)}`, { method: "DELETE" }).catch(() => null);
    if (response?.ok) {
      // Another key may be waiting to be copied: only the new one takes its text away.
      if (!newKey?.older.includes(key.id)) setNewKey(null);
      router.refresh();
    } else {
      setProblem("revoke");
    }
    setBusy(false);
  };

  return (
    <div className="rounded-xl border border-quill-border bg-quill-surface px-4 py-3">
      <p className="text-sm font-medium">{t("Agent keys")}</p>
      <p className="mt-0.5 text-xs text-quill-muted">
        {t("A key lets an agent on your computer, such as Claude Code, send its activity to Nirlo and read the list of your chats. Treat it like a password.")}{" "}
        <Link href="/docs/connect-claude-code" className="underline hover:text-quill-text">
          {t("How to connect Claude Code")}
        </Link>
      </p>

      {keys.length > 0 && (
        <ul className="mt-3 divide-y divide-quill-border">
          {keys.map((key) => (
            <li key={key.id} className="flex items-center justify-between gap-3 py-2">
              <div className="min-w-0">
                <p className="break-words text-sm">{key.label}</p>
                <p className="text-xs text-quill-muted">
                  {t("Created {date}", { date: key.created ? localDateTime(key.created, LONG_DATE) : "—" })} · {key.lastUsed ? t("Last used {date}", { date: localDateTime(key.lastUsed) }) : t("Never used")}
                </p>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="shrink-0"
                disabled={busy}
                aria-label={t("Revoke {name}", { name: key.label })}
                onClick={() => void revoke(key)}
              >
                {t("Revoke")}
              </Button>
            </li>
          ))}
        </ul>
      )}

      {newKey && (
        <div role="status" className="mt-3 rounded-lg border border-quill-border bg-quill-bg p-3">
          <p className="text-sm">{t("Copy this key now. It is shown only once.")}</p>
          <div className="mt-2 flex flex-col gap-2 sm:flex-row sm:items-center">
            <code className="min-w-0 flex-1 break-all text-xs">{newKey.value}</code>
            <Button type="button" variant="outline" size="sm" onClick={async () => setCopied(await copyText(newKey.value))}>
              {copied ? t("Copied") : t("Copy")}
            </Button>
          </div>
        </div>
      )}

      <form onSubmit={(event) => void create(event)} className="mt-3 flex flex-col gap-2 sm:flex-row">
        <Input
          value={label}
          onChange={(event) => setLabel(event.target.value)}
          aria-label={t("Key name")}
          placeholder={t("Key name, for example: my laptop")}
          maxLength={64}
          required
        />
        <Button type="submit" variant="outline" disabled={busy} className="shrink-0">
          {t("Create a key")}
        </Button>
      </form>

      {problem && (
        <p role="alert" className="mt-2 text-xs text-quill-red">
          {problem === "limit"
            ? t("You can have up to {n} keys. Revoke one first.", { n: MAX_AGENT_KEYS })
            : problem === "create"
              ? t("The key could not be created. Please try again.")
              : t("The key could not be revoked. Please try again.")}
        </p>
      )}
    </div>
  );
}
