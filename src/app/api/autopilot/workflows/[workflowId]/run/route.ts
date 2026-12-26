import { NextResponse } from "next/server";
import { auth } from "@/lib/auth/server";
import { headers as nextHeaders } from "next/headers";
import { createAutopilotRun, getAutopilotWorkflowById, updateAutopilotWorkflowByUserId } from "@/lib/data/db-helpers";
import { describeErrorForLog, isMissingAutopilotColumn } from "@/lib/autopilot/errors";
import { RUN_IN_PROGRESS_MESSAGE, RUN_NOT_RECORDED_MESSAGE, RUN_UNAVAILABLE_MESSAGE } from "@/lib/autopilot/run-now";
import { releaseRunSlot, takeRunSlot } from "@/lib/autopilot/run-slot";
import { runWorkflow, type WorkflowRow } from "@/lib/autopilot/run-workflow";
import { guardAutopilotSchema } from "@/lib/autopilot/schema-guard";

export const dynamic = "force-dynamic";

/** One run: WORKFLOW_MODEL_TIMEOUT_MS (50 s) for the model, with room for the database. */
export const maxDuration = 90;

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

  // One run of a workflow at a time, shared with the cron (see run-slot.ts).
  const slot = await takeRunSlot(workflowId);
  if (slot.unavailable) {
    console.error(JSON.stringify({ event: "autopilot.run_now.run_slot_unavailable", workflowId }));
    return NextResponse.json({ error: RUN_UNAVAILABLE_MESSAGE }, { status: 503, headers: { "retry-after": "60" } });
  }
  if (!slot.allowed) {
    return NextResponse.json(
      { error: RUN_IN_PROGRESS_MESSAGE },
      { status: 409, headers: { "retry-after": String(slot.retryAfterSeconds) } },
    );
  }

  try {
    return await runAndRecord(workflow);
  } finally {
    await releaseRunSlot(workflowId);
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
