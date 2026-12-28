import { after } from "next/server";
import { REQUEST_WAIT_MS } from "@/lib/agent/control";
import type { WorkflowRunResult } from "@/lib/autopilot/run-workflow";
import { forgetPushEndpoint, listPushTargets } from "@/lib/data/push-subscriptions";
import { FR } from "@/lib/i18n/fr";
import { translate, type Locale, type Message, type Translate } from "@/lib/i18n/translate";
import { sendPush, type PushTarget } from "@/lib/push/web-push";

/**
 * What Nirlo tells the user's devices. An alert can be read on a locked screen: it names the
 * workflow, never the command that waits nor the result.
 */
export type Alert = {
  title: Message;
  body: Message;
  /** The name of the workflow, for `{name}` in the title. */
  name?: string;
  /** The page a tap opens. */
  url: string;
  /** A newer alert of the same subject takes the place of the older one. */
  tag: string;
  ttlSeconds: number;
  urgent: boolean;
};

const DAY_SECONDS = 24 * 60 * 60;
const NAME_MAX_CHARS = 80;

/** The alert of a scheduled run. A run started by hand needs none: its owner is looking at it. */
export function autopilotAlert(
  workflow: { id: string; name: string },
  { status, mode, chatId }: Pick<WorkflowRunResult, "status" | "mode" | "chatId">,
): Alert {
  const common = { name: workflow.name, tag: `autopilot-${workflow.id}`, ttlSeconds: DAY_SECONDS, urgent: false };
  if (status === "refused") {
    return { ...common, title: '"{name}" is waiting for you', body: "The tools Autopilot may use changed. Approve it to resume.", url: "/approvals" };
  }
  if (status === "failed") {
    return { ...common, title: '"{name}" failed', body: "The reason is in the run history.", url: "/autopilot" };
  }
  if (mode === "observe") {
    return { ...common, title: '"{name}": dry run complete', body: "Read the result, then turn it on if you are happy with it.", url: "/autopilot" };
  }
  return chatId
    ? { ...common, title: '"{name}" is done', body: "The result is in your chats.", url: `/agent?chat=${chatId}` }
    : { ...common, title: '"{name}" is done', body: "The result is in the run history.", url: "/autopilot" };
}

export function agentRequestAlert(requestId: string): Alert {
  return {
    title: "Claude Code is waiting for you",
    body: "Answer within 5 minutes, or the action is denied.",
    url: "/approvals",
    tag: `agent-request-${requestId}`,
    ttlSeconds: REQUEST_WAIT_MS / 1000,
    urgent: true,
  };
}

/** Shown once on a device where alerts were just turned on: it proves that they arrive. */
export const WELCOME_ALERT: Alert = {
  title: "Alerts are on",
  body: "Nirlo will tell you here when something ends, fails or needs you.",
  url: "/approvals",
  tag: "alerts-on",
  ttlSeconds: 60,
  urgent: true,
};

/** What public/sw.js receives. */
export function alertText(alert: Alert, locale: Locale): string {
  const t: Translate = (message, values) => translate(locale === "fr" ? FR : null, message, values);
  const name = alert.name && alert.name.length > NAME_MAX_CHARS ? `${alert.name.slice(0, NAME_MAX_CHARS)}…` : alert.name;
  return JSON.stringify({
    title: t(alert.title, name === undefined ? undefined : { name }),
    body: t(alert.body),
    url: alert.url,
    tag: alert.tag,
  });
}

/**
 * The browser is gone (404, 410), or it accepts another key only (403), which happens once the secret
 * of the site has changed. Forgotten, the device shows its alerts as off, and they can be turned on again.
 */
const UNREACHABLE = [403, 404, 410];

/** The address of a device lets anyone who has it reach the push service: only its host is logged. */
function logFailure(target: PushTarget, reason: string | number) {
  console.warn(JSON.stringify({ event: "push.send_failed", host: new URL(target.endpoint).hostname, reason }));
}

async function sendToDevice(target: PushTarget & { locale: Locale }, alert: Alert): Promise<void> {
  try {
    const status = await sendPush(target, alertText(alert, target.locale), { ...alert, topic: alert.tag });
    if (status >= 300) logFailure(target, status);
    if (UNREACHABLE.includes(status)) await forgetPushEndpoint(target.endpoint);
  } catch (error) {
    logFailure(target, error instanceof Error ? error.name : "unknown");
  }
}

/** Never throws: an alert that cannot be sent changes nothing else. */
export async function sendAlert(userId: string, alert: Alert): Promise<void> {
  try {
    const targets = await listPushTargets(userId);
    await Promise.all(targets.map((target) => sendToDevice(target, alert)));
  } catch (error) {
    console.warn(JSON.stringify({ event: "push.list_failed", error: error instanceof Error ? error.name : "unknown" }));
  }
}

/** Sends once the answer of the route has left, so nobody waits for the push services. */
export function scheduleAlert(userId: string, alert: Alert): void {
  const task = () => sendAlert(userId, alert);
  try {
    after(task);
  } catch {
    // Outside a request (scripts, tests).
    void task();
  }
}
