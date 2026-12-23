import { NextResponse } from "next/server";
import { auth } from "@/lib/auth/server";
import { headers as nextHeaders } from "next/headers";
import { createAutopilotRun, getAutopilotWorkflowById, updateAutopilotWorkflowByUserId } from "@/lib/data/db-helpers";
import { describeErrorForLog, isMissingAutopilotColumn } from "@/lib/autopilot/errors";
import { RUN_IN_PROGRESS_MESSAGE, RUN_NOT_RECORDED_MESSAGE } from "@/lib/autopilot/run-now";
import { runWorkflow, type WorkflowRow } from "@/lib/autopilot/run-workflow";
import { guardAutopilotSchema } from "@/lib/autopilot/schema-guard";
import { checkRateLimit, releaseRateLimit } from "@/lib/observability/rate-limit";

export const dynamic = "force-dynamic";

/** One run: WORKFLOW_MODEL_TIMEOUT_MS (50 s) for the model, with room for the database. */
export const maxDuration = 90;

/**
 * Longer than maxDuration, so that a run in progress never loses its slot. A slot that was not
 * given back (instance stopped) frees itself after this long.
 */
const RUN_SLOT_MS = 120_000;

interface Params {
  params: Promise<{ workflowId: string }>;
}

async function getSessionUserId() {
  const sessionData = await auth.api.getSession({ headers: await nextHeaders() }).catch(() => null);
  return sessionData?.user?.id ?? null;
}

// A missing Autopilot column answers 503 with the migration to run (see schema-guard.ts).
export async function POST(request: Request, context: Params) {
  return guardAutopilotSchema(() => runNow(request, context));
}

async function runNow(_: Request, { params }: Params) {
  const userId = await getSessionUserId();
  if (!userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { workflowId } = await params;
  const workflow = await getAutopilotWorkflowById(workflowId);
  if (!workflow || workflow.userId !== userId) {
    return NextResponse.json({ error: "Workflow not found" }, { status: 404 });
  }

  if (workflow.status !== "active") {
    return NextResponse.json({ error: "Workflow is paused" }, { status: 400 });
  }

  // One run of a workflow at a time: a double click, or a second tab, must not call and
  // bill the model twice.
  const slotKey = `autopilot:running:workflow:${workflowId}`;
  const slot = await checkRateLimit({ key: slotKey, max: 1, windowMs: RUN_SLOT_MS });
  if (!slot.allowed) {
    return NextResponse.json(
      { error: RUN_IN_PROGRESS_MESSAGE },
      { status: 409, headers: { "retry-after": String(slot.retryAfterSeconds) } },
    );
  }

  try {
    return await runAndRecord(workflow);
  } finally {
    await releaseRateLimit(slotKey);
  }
}

async function runAndRecord(workflow: WorkflowRow) {
  const { id: workflowId, userId } = workflow;

  // The runner of the cron: same policy gate, budgets, model, action log and usage records.
  // It never throws. The schedule (nextRunAt) is left as it is.
  const { status, summary, mode, reasonCode, toolCalls, chatId } = await runWorkflow(
    workflow,
    {},
    "/api/autopilot/workflows/[workflowId]/run",
  );

  // Independent writes, as in the cron: one failing must not stop the other.
  const [runWrite, workflowWrite] = await Promise.allSettled([
    createAutopilotRun({
      workflowId,
      userId,
      status,
      mode,
      reasonCode,
      toolCalls,
      summary,
      ...(status === "failed" ? { errorMessage: summary } : {}),
    }),
    updateAutopilotWorkflowByUserId(workflowId, userId, { lastRunAt: new Date(), lastRunStatus: status }),
  ]);

  if (workflowWrite.status === "rejected") {
    logWriteFailure("autopilot.run_now.workflow_update_failed", workflowId, workflowWrite.reason);
  }
  if (runWrite.status === "rejected") {
    // The guard answers this one with the migration to run.
    if (isMissingAutopilotColumn(runWrite.reason)) throw runWrite.reason;
    logWriteFailure("autopilot.run_now.run_record_failed", workflowId, runWrite.reason);
    return NextResponse.json({ error: RUN_NOT_RECORDED_MESSAGE }, { status: 500 });
  }

  return NextResponse.json({ run: runWrite.value, chatId: chatId ?? null }, { status: 201 });
}

// The error message is left out: a failed write's message can carry the model's answer.
function logWriteFailure(event: string, workflowId: string, err: unknown) {
  console.error(JSON.stringify({ event, workflowId, ...describeErrorForLog(err) }));
}
