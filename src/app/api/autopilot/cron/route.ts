/**
 * GET  /api/autopilot/cron  (Vercel Cron, every hour: see vercel.json)
 * POST /api/autopilot/cron  (manual run)
 *
 * Finds active workflows whose nextRunAt is in the past and runs each one as its
 * owner (see src/lib/autopilot/run-workflow.ts), at most
 * MAX_WORKFLOWS_PER_INVOCATION per invocation, one per account before any account gets a second
 * (see src/lib/autopilot/due-workflows.ts). Vercel invokes cron
 * jobs with GET, so GET is the handler that matters; POST stays for manual runs.
 *
 * An active workflow runs only under the tool policy its owner approved; otherwise the
 * run is recorded as `refused` (`policy_changed`) and nothing is called. A workflow in
 * observe mode runs as a dry run (see src/lib/autopilot/run-workflow.ts).
 *
 * Per workflow: (1) claim it by moving nextRunAt to its next slot, (2) run it,
 * (3) record the run and the last-run fields, each write on its own. The claim comes
 * first so a database that keeps refusing the write cannot get the workflow picked
 * (and billed) again on every tick: when the claim fails the model is not called. The
 * cost is at-most-once delivery: a run lost after the claim waits for its next slot.
 * Two passes at the same moment (Vercel can send one twice) never run a workflow twice: the
 * claim succeeds for one only. A workflow its owner is running by hand is left due, for the
 * next pass (see src/lib/autopilot/run-slot.ts). When the counter behind that slot cannot answer,
 * the workflow still runs, on the claim alone, and an error is logged: a broken counter must not
 * stop every scheduled run. When the budget of its owner cannot be checked, or the daily budget of
 * the whole site is spent, the model is not called, the claim is undone and an error is logged: the workflow waits for the next pass.
 *
 * A stored nextRunAt that is not on the workflow's schedule (saved before computeNextRunAt
 * followed it) is corrected first: when the real date is still to come, the workflow is
 * rescheduled and not run.
 *
 * When the database is behind the code (an Autopilot column is missing, Postgres 42703),
 * the due-workflows query fails: the route answers 503 and names the migration file
 * instead of a bare 500 (see src/lib/autopilot/schema-guard.ts).
 *
 * Each run is then told to the devices where its owner turned alerts on (src/lib/push/alerts.ts).
 *
 * Before the workflows, the same pass deletes the agent actions older than
 * AGENT_ACTIONS_RETENTION_DAYS (90 days, src/lib/data/agent-actions.ts). The purge is best
 * effort: when it fails, the workflows still run. It also deletes the rate limit counters whose
 * window ended more than a day ago (src/lib/observability/rate-limit-postgres.ts).
 *
 * Protected by CRON_SECRET — Vercel injects Authorization: Bearer <secret>
 * automatically for cron invocations.
 */

import { NextRequest, NextResponse } from "next/server";
import {
  claimDueAutopilotWorkflow,
  createAutopilotRun,
  unclaimAutopilotWorkflow,
  updateAutopilotWorkflowByUserId,
} from "@/lib/data/db-helpers";
import { computeNextRunAt, isScheduleDate, normalizeCronExpression } from "@/lib/extensions/autopilot";
import { dueWorkflowsQuery } from "@/lib/autopilot/due-workflows";
import { releaseRunSlot, takeRunSlot } from "@/lib/autopilot/run-slot";
import { MAX_WORKFLOWS_PER_INVOCATION, runWorkflow } from "@/lib/autopilot/run-workflow";
import {
  describeErrorForLog,
  describeUnexpectedErrorForLog,
  isMissingAutopilotColumn,
} from "@/lib/autopilot/errors";
import { AUTOPILOT_MIGRATION_FILE, guardAutopilotSchema } from "@/lib/autopilot/schema-guard";
import { purgeOldAgentActions } from "@/lib/data/agent-actions";
import { purgeOldAgentRequests } from "@/lib/data/agent-control";
import { purgeOldAnswerReports } from "@/lib/data/answer-reports";
import { sendAnswerReportNotice } from "@/lib/email/answer-report-notice";
import { autopilotAlert, scheduleAlert } from "@/lib/push/alerts";
import { purgeExpiredRateLimitCounters } from "@/lib/observability/rate-limit-postgres";

export const maxDuration = 300;
export const dynamic = "force-dynamic";

/**
 * One line per failure, keyed by workflow id. For a failed write the error message is
 * left out on purpose (see describeErrorForLog): it can carry the prompt or the model's
 * answer.
 */
function logBookkeepingFailure(
  event: string,
  workflowId: string,
  err: unknown,
  describe: (err: unknown) => object = describeErrorForLog,
) {
  // A write that failed on a missing Autopilot column says which SQL to run.
  const migration = isMissingAutopilotColumn(err) ? { migration: AUTOPILOT_MIGRATION_FILE } : {};
  console.error(JSON.stringify({ event, workflowId, ...migration, ...describe(err) }));
}

function isAuthorized(req: NextRequest): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const auth = req.headers.get("authorization") ?? "";
  return auth === `Bearer ${secret}`;
}

async function handleCron(req: NextRequest) {
  if (!isAuthorized(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  // Never throws; a failure is logged by purgeOldAgentActions itself.
  const purged = await purgeOldAgentActions();
  if (purged !== null) console.info(JSON.stringify({ event: "agent_action_log.purged", rows: purged }));
  const purgedRequests = await purgeOldAgentRequests();
  if (purgedRequests !== null) console.info(JSON.stringify({ event: "agent_request.purged", rows: purgedRequests }));
  const purgedReports = await purgeOldAnswerReports();
  if (purgedReports !== null) console.info(JSON.stringify({ event: "answer_report.purged", rows: purgedReports }));
  await sendAnswerReportNotice();
  const purgedCounters = await purgeExpiredRateLimitCounters();
  if (purgedCounters !== null) console.info(JSON.stringify({ event: "rate_limit_counter.purged", rows: purgedCounters }));

  return guardAutopilotSchema(runDueWorkflows);
}

async function runDueWorkflows() {
  const now = new Date();

  // The slice also bounds the batch when the query layer ignores the limit.
  const dueWorkflows = (await dueWorkflowsQuery(now, MAX_WORKFLOWS_PER_INVOCATION)).slice(
    0,
    MAX_WORKFLOWS_PER_INVOCATION,
  );

  if (dueWorkflows.length === 0) {
    return NextResponse.json({ ran: 0, skipped: 0, message: "No workflows due." });
  }

  const results: { id: string; status: string }[] = [];

  for (const workflow of dueWorkflows) {
    let slotTaken = false;
    try {
      const { cronExpression, timezone } = workflow;

      // A stored expression that can never fire has no next date: it stops being due.
      const valid = normalizeCronExpression(cronExpression) !== null;
      const stored = workflow.nextRunAt ?? now;
      const scheduledAt = !valid || isScheduleDate(stored) ? stored : computeNextRunAt(cronExpression, timezone, stored);
      const known = isScheduleDate(scheduledAt);
      const due = valid && known && scheduledAt <= now;
      const upcoming = known && !due ? scheduledAt : null;
      const nextRunAt = valid ? (upcoming ?? computeNextRunAt(cronExpression, timezone, now)) : null;

      if (due) {
        const slot = await takeRunSlot(workflow.id);
        slotTaken = slot.allowed;
        if (slot.unavailable) {
          console.error(JSON.stringify({ event: "autopilot.cron.run_slot_unavailable", workflowId: workflow.id }));
        } else if (!slotTaken) {
          console.warn(JSON.stringify({ event: "autopilot.cron.already_running", workflowId: workflow.id }));
          results.push({ id: workflow.id, status: "skipped" });
          continue;
        }
      }

      // 1. Claim. If nextRunAt cannot move, running the model would only bill it again
      // on the next tick, so the workflow is skipped and the others carry on.
      try {
        const claimed = await claimDueAutopilotWorkflow(workflow.id, workflow.userId, now, nextRunAt);
        if (!claimed) {
          results.push({ id: workflow.id, status: "skipped" });
          continue;
        }
      } catch (err) {
        logBookkeepingFailure("autopilot.cron.claim_failed", workflow.id, err);
        results.push({ id: workflow.id, status: "skipped" });
        continue;
      }

      // Not due after all: the date is now corrected, and nothing is called.
      if (!due) {
        console.warn(
          JSON.stringify({
            event: valid ? "autopilot.cron.rescheduled" : "autopilot.cron.schedule_invalid",
            workflowId: workflow.id,
            nextRunAt: nextRunAt?.toISOString() ?? null,
          }),
        );
        results.push({ id: workflow.id, status: "skipped" });
        continue;
      }

      // 2. Run.
      const run = await runWorkflow(workflow);
      const { status, summary, mode, reasonCode, toolCalls, deferred } = run;

      // No model was called: the workflow gets its date back and waits for the next pass. An
      // error, not a warning: while it lasts, no scheduled run happens.
      if (deferred) {
        console.error(JSON.stringify({ event: "autopilot.cron.budget_unavailable", workflowId: workflow.id }));
        results.push({ id: workflow.id, status: "skipped" });
        try {
          if (nextRunAt) await unclaimAutopilotWorkflow(workflow.id, workflow.userId, nextRunAt, scheduledAt);
        } catch (err) {
          logBookkeepingFailure("autopilot.cron.unclaim_failed", workflow.id, err);
        }
        continue;
      }

      // 3. Record. The two writes are independent: one failing must not stop the other.
      const [runWrite, workflowWrite] = await Promise.allSettled([
        createAutopilotRun({
          workflowId: workflow.id,
          userId: workflow.userId,
          status,
          mode,
          reasonCode,
          toolCalls,
          summary,
          ...(status === "failed" ? { errorMessage: summary } : {}),
        }),
        updateAutopilotWorkflowByUserId(workflow.id, workflow.userId, {
          lastRunAt: now,
          lastRunStatus: status,
        }),
      ]);
      if (runWrite.status === "rejected") {
        logBookkeepingFailure("autopilot.cron.run_record_failed", workflow.id, runWrite.reason);
      }
      if (workflowWrite.status === "rejected") {
        logBookkeepingFailure("autopilot.cron.workflow_update_failed", workflow.id, workflowWrite.reason);
      }

      scheduleAlert(workflow.userId, autopilotAlert(workflow, run));

      // Anything not fully recorded counts as failed, so the response flags it.
      const recorded = runWrite.status === "fulfilled" && workflowWrite.status === "fulfilled";
      results.push({ id: workflow.id, status: recorded ? status : "failed" });
    } catch (err) {
      // One workflow must never stop the others. Each database write above has its own
      // handler and runWorkflow does not throw, so this is a bug in the code: keep its
      // message so it can be found (see describeUnexpectedErrorForLog).
      logBookkeepingFailure("autopilot.cron.workflow_failed", workflow.id, err, describeUnexpectedErrorForLog);
      results.push({ id: workflow.id, status: "failed" });
    } finally {
      if (slotTaken) await releaseRunSlot(workflow.id);
    }
  }

  const ran = results.filter((result) => result.status !== "skipped").length;
  return NextResponse.json({ ran, skipped: results.length - ran, results });
}

export async function GET(req: NextRequest) {
  return handleCron(req);
}

export async function POST(req: NextRequest) {
  return handleCron(req);
}
