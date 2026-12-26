"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { WebsiteOnly } from "@/components/AndroidApp";
import { useDateLocale, useLocale, useT } from "@/components/LocaleProvider";
import { sitePath } from "@/lib/i18n/site-path";
import { Button } from "@/components/ui/button";
import { Miella } from "@/components/ui/Miella";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { answerRequest, changeAgent, loadAgents } from "@/lib/agent/agents-client";
import {
  AGENT_RISKS,
  RULE_LEVELS,
  type AgentRisk,
  type AgentsState,
  type ControlledAgent,
  type RuleLevel,
  type WaitingRequest,
} from "@/lib/agent/control";
import type { Message } from "@/lib/i18n/translate";

/** An action waits 5 minutes at most, so the page looks for new ones while it is on screen. */
const REFRESH_MS = 4_000;

const RISK_TEXT: Record<AgentRisk, Message> = {
  push: "Send code (git push)",
  delete: "Delete files or data",
  deploy: "Put online",
};
const LEVEL_TEXT: Record<RuleLevel, Message> = {
  always: "Do not ask in Nirlo",
  ask: "Ask me",
  never: "Never allow",
};

/** The user's agents outside Nirlo, kept up to date while the page is visible. Null until loaded. */
export function useAgents(enabled: boolean) {
  const [state, setState] = useState<AgentsState | null>(null);
  const [failed, setFailed] = useState(false);

  const refresh = useCallback(async () => {
    try {
      setState(await loadAgents());
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, []);

  useEffect(() => {
    if (!enabled) return;
    const tick = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    const first = setTimeout(tick, 0);
    const timer = setInterval(tick, REFRESH_MS);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [enabled, refresh]);

  return { state, failed, refresh };
}

type Notify = (notice: { text: string; error: boolean } | null) => void;

/** The actions of outside agents that wait for an answer. */
export function AgentRequests({ requests, refresh, notify }: { requests: WaitingRequest[]; refresh: () => Promise<void>; notify: Notify }) {
  const t = useT();
  const [busy, setBusy] = useState(false);

  const answer = async (request: WaitingRequest, approved: boolean) => {
    setBusy(true);
    notify(null);
    const outcome = await answerRequest(request.id, approved);
    notify(
      outcome === "failed"
        ? { text: t("Your answer could not be saved. Please try again."), error: true }
        : outcome === "closed"
          ? { text: t("This request has already been handled or has expired."), error: true }
          : { text: approved ? t("Approved. The agent goes on.") : t("Denied. The action does not run."), error: false },
    );
    await refresh();
    setBusy(false);
  };

  if (requests.length === 0) return null;
  return (
    <section className="flex flex-col gap-3">
      <h2 className="px-1 text-sm font-medium text-quill-honey-text">{t("An agent is waiting for you · {n}", { n: requests.length })}</h2>
      {requests.map((request) => (
        <AgentRequestCard key={request.id} request={request} busy={busy} onAnswer={(approved) => void answer(request, approved)} />
      ))}
    </section>
  );
}

/** The empty page. It says that nothing waits only once the agents are known: not while they load, nor after a failure. */
export function NothingWaiting({ agents, failed }: { agents: AgentsState | null; failed: boolean }) {
  const t = useT();
  if (failed || agents?.requests.length) return null;
  if (!agents) return <p className="px-1 text-sm text-quill-muted">{t("Loading…")}</p>;
  return (
    <div className="flex flex-col items-center px-1 pt-6 text-center">
      <Miella mood="happy" className="h-24 w-24" />
      <p className="mt-4 text-base font-medium">{t("Nothing is waiting for you.")}</p>
      <p className="mt-1 text-sm">{t("Miella is guarding the door.")}</p>
      <p className="mt-1 text-sm text-quill-muted">
        {t("Actions of Claude Code and Autopilot workflows that need your approval appear here.")}
      </p>
    </div>
  );
}

export function AgentRequestCard({
  request,
  busy,
  onAnswer,
}: {
  request: WaitingRequest;
  busy: boolean;
  onAnswer: (approved: boolean) => void;
}) {
  const t = useT();
  const locale = useDateLocale();
  const until = new Date(request.expiresAt).toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" });
  return (
    <article className="rounded-2xl border border-quill-honey bg-quill-honey-soft p-4">
      <p className="flex items-center gap-2 text-[13px]">
        <Miella mood="waiting" />
        <span className="min-w-0 break-words">{t("Claude Code")} · {request.agentName}</span>
      </p>
      <h3 className="mt-2 text-[17px] font-semibold leading-snug">{request.risks.map((risk) => t(RISK_TEXT[risk])).join(" + ")}</h3>
      <pre className="mt-2 max-h-60 overflow-y-auto whitespace-pre-wrap break-all rounded-lg border border-quill-border bg-quill-bg p-3 font-mono text-[13px]">
        {request.lines.join("\n")}
      </pre>
      {request.folder && <p className="mt-2 break-all text-sm">{t("In the folder {folder}", { folder: request.folder })}</p>}
      <p className="mt-3 text-sm">{t("Denied automatically at {time} if you do not answer.", { time: until })}</p>
      <div className="mt-3 flex gap-2.5">
        <Button
          type="button"
          variant="outline"
          disabled={busy}
          onClick={() => onAnswer(false)}
          className="h-12 flex-1 rounded-xl text-[15px] font-semibold"
        >
          {t("Deny")}
        </Button>
        <Button
          type="button"
          disabled={busy}
          onClick={() => onAnswer(true)}
          className="h-12 flex-1 rounded-xl bg-quill-text text-[15px] font-semibold text-quill-bg hover:bg-quill-text/90"
        >
          {t("Approve")}
        </Button>
      </div>
    </article>
  );
}

/** Stop, resume and rules of each outside agent. */
export function AgentList({ state, refresh, notify }: { state: AgentsState; refresh: () => Promise<void>; notify: Notify }) {
  const { agents, requests, canControl } = state;
  const t = useT();
  const [busy, setBusy] = useState(false);

  const change = async (agent: ControlledAgent, next: Parameters<typeof changeAgent>[1]) => {
    setBusy(true);
    notify(null);
    const saved = await changeAgent(agent.id, next);
    if (!saved) notify({ text: t("The change could not be saved. Please try again."), error: true });
    await refresh();
    setBusy(false);
  };

  if (agents.length === 0) return null;
  return (
    <section className="flex flex-col gap-3">
      <h2 className="px-1 text-sm font-medium text-quill-muted">{t("Your agents")}</h2>
      {!canControl && <ProNote />}
      {agents.map((agent) => (
        <AgentCard
          key={agent.id}
          agent={agent}
          canControl={canControl}
          waiting={requests.some((request) => request.agentId === agent.id)}
          busy={busy}
          onChange={(next) => void change(agent, next)}
        />
      ))}
    </section>
  );
}

export function ProNote() {
  const t = useT();
  const locale = useLocale();
  return (
    <p className="px-1 text-sm">
      {t("Approving actions and stopping an agent are part of Pro. On Free, Claude Code follows its own permissions, and its actions stay in your activity log.")}{" "}
      <WebsiteOnly>
        <Link href={sitePath(locale, "/pricing")} className="underline underline-offset-4">
          {t("See plans")}
        </Link>
      </WebsiteOnly>
    </p>
  );
}

export function AgentCard({
  agent,
  canControl,
  waiting,
  busy,
  onChange,
}: {
  agent: ControlledAgent;
  canControl: boolean;
  /** One of its actions waits for an answer. */
  waiting: boolean;
  busy: boolean;
  onChange: (change: Parameters<typeof changeAgent>[1]) => void;
}) {
  const t = useT();
  const locale = useDateLocale();
  const lastUsed = agent.lastUsedAt
    ? new Date(agent.lastUsedAt).toLocaleString(locale, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })
    : null;
  return (
    <article className="rounded-2xl border border-quill-border bg-quill-surface p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="break-words text-[15px] font-semibold">{agent.name}</h3>
          <p className="mt-0.5 text-[13px] text-quill-muted">
            {t("Claude Code")} · {lastUsed ? t("Last used {date}", { date: lastUsed }) : t("Never used")}
          </p>
        </div>
        {(canControl || agent.stopped || waiting) && (
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            onClick={() => onChange({ stopped: !agent.stopped })}
            aria-label={agent.stopped ? t("Resume {name}", { name: agent.name }) : t("Stop {name}", { name: agent.name })}
            className={`h-11 shrink-0 rounded-xl px-5 font-semibold ${agent.stopped ? "" : "text-quill-red"}`}
          >
            {agent.stopped ? t("Resume|agent") : t("Stop|agent")}
          </Button>
        )}
      </div>
      {agent.stopped && (
        <p className="mt-2 text-sm">{t("Stopped. Its next action will be refused. A command that already runs is not cut.")}</p>
      )}
      {canControl && (
        <Collapsible className="mt-2">
          <CollapsibleTrigger asChild>
            <Button type="button" variant="ghost" className="h-11 px-0 text-sm text-quill-muted underline underline-offset-4 hover:bg-transparent">
              {t("Rules")}
            </Button>
          </CollapsibleTrigger>
          <CollapsibleContent className="flex flex-col gap-3 pt-1">
            {AGENT_RISKS.map((risk) => (
              <div key={risk} className="flex items-center justify-between gap-3">
                <span className="min-w-0 text-sm">{t(RISK_TEXT[risk])}</span>
                <Select
                  value={agent.rules[risk]}
                  disabled={busy}
                  onValueChange={(level) => onChange({ rules: { ...agent.rules, [risk]: level as RuleLevel } })}
                >
                  <SelectTrigger aria-label={t(RISK_TEXT[risk])} className="h-11 w-48 shrink-0">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {RULE_LEVELS.map((level) => (
                      <SelectItem key={level} value={level}>
                        {t(LEVEL_TEXT[level])}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            ))}
            <p className="text-[13px] text-quill-muted">
              {t("Nirlo recognises the usual commands, not all of them. Claude Code still applies its own permissions.")}
            </p>
          </CollapsibleContent>
        </Collapsible>
      )}
    </article>
  );
}
