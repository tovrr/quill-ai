import { CronExpressionParser } from "cron-parser";
import { errorForLog } from "@/lib/observability/error-reporting";

const SIMPLE_CRON_PART = /^([*]|\d+|\d+-\d+|\*\/\d+|\d+(,\d+)*)$/;

function normalizeWhitespace(input: string) {
  return input.replace(/\s+/g, " ").trim();
}

export function normalizeWorkflowName(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const name = normalizeWhitespace(input);
  if (!name) return null;
  return name.length > 80 ? `${name.slice(0, 80).trimEnd()}...` : name;
}

export function normalizeWorkflowPrompt(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const prompt = input.trim();
  if (!prompt) return null;
  if (prompt.length > 4000) return prompt.slice(0, 4000);
  return prompt;
}

export function normalizeTimezone(input: unknown): string {
  if (typeof input !== "string") return "UTC";
  const timezone = input.trim() || "UTC";
  try {
    // Intl throws for invalid timezone names.
    new Intl.DateTimeFormat("en-US", { timeZone: timezone });
    return timezone;
  } catch {
    return "UTC";
  }
}

export function normalizeCronExpression(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const expression = input.trim().replace(/\s+/g, " ");
  if (!expression) return null;

  const parts = expression.split(" ");
  if (parts.length !== 5) return null;
  if (!parts.every((part) => SIMPLE_CRON_PART.test(part))) return null;
  // The shape is right; the values must also give a date ("0 99 * * *" does not).
  try {
    parseNextRunAt(expression, "UTC", new Date());
    return expression;
  } catch {
    return null;
  }
}

function parseNextRunAt(cronExpression: string, timezone: string, after: Date): Date {
  return CronExpressionParser.parse(cronExpression, { currentDate: after, tz: timezone }).next().toDate();
}

/**
 * The first time a 5-field cron expression fires after a given moment, in the workflow's
 * timezone. cron-parser can fail on a valid schedule (around a half-hour clock change, for
 * instance). The error is then logged and the result is `after` itself, one millisecond past
 * its minute: isScheduleDate tells it from a real date, so the hourly check picks the
 * workflow up, runs nothing, and looks for the date again.
 */
export function computeNextRunAt(cronExpression: string, timezone = "UTC", after = new Date()): Date {
  try {
    return parseNextRunAt(cronExpression, timezone, after);
  } catch (err) {
    console.error(
      JSON.stringify({
        event: "autopilot.schedule.next_date_failed",
        cronExpression,
        timezone,
        after: after.toISOString(),
        errorMessage: errorForLog(err),
      }),
    );
    return new Date(Math.floor(after.getTime() / 60_000) * 60_000 + 1);
  }
}

/**
 * True for a date the schedule gave: a cron expression fires on a whole minute. The dates saved
 * before computeNextRunAt followed the schedule ("one hour later", to the millisecond) and the
 * ones it returns when it finds none do not. Asking the parser again would not do: it does not
 * give back a time that falls in the hour skipped by the change to summer time.
 */
export function isScheduleDate(date: Date): boolean {
  return date.getTime() % 60_000 === 0;
}
