import { CronExpressionParser } from "cron-parser";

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
  return computeNextRunAt(expression) ? expression : null;
}

/**
 * The first time a 5-field cron expression fires after a given moment, in the workflow's
 * timezone. Null when it never fires (an hour 99, a 30 February): such a workflow is never
 * due. There is no guessed date on purpose, because a guess would run, and bill, the
 * workflow on days its owner did not choose.
 */
export function computeNextRunAt(cronExpression: string, timezone = "UTC", after = new Date()): Date | null {
  try {
    return CronExpressionParser.parse(cronExpression, { currentDate: after, tz: timezone }).next().toDate();
  } catch {
    return null;
  }
}

/**
 * The scheduled time a stored nextRunAt stands for: itself when it is on the schedule,
 * otherwise the first one after it. Dates saved before computeNextRunAt followed the
 * schedule were always "one hour later", whatever the cron expression said.
 */
export function scheduledRunAt(cronExpression: string, timezone: string, nextRunAt: Date): Date | null {
  return computeNextRunAt(cronExpression, timezone, new Date(nextRunAt.getTime() - 1));
}
