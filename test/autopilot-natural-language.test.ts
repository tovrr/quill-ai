import { describe, expect, it } from "vitest";
import { describeCron, parseWorkflowRequest } from "@/lib/autopilot/natural-language";
import { normalizeCronExpression } from "@/lib/extensions/autopilot";

function draft(input: string) {
  const result = parseWorkflowRequest(input);
  if (!result.ok) throw new Error(`not parsed: ${input} (${result.missing.join(", ")})`);
  return result;
}

describe("parseWorkflowRequest: schedules", () => {
  const cases: Array<[string, string]> = [
    ["Every Monday at 9am, summarize the latest AI news", "0 9 * * 1"],
    ["every day at 8:30 send me a digest of tech headlines", "30 8 * * *"],
    ["Daily at 6pm: list open GitHub issues", "0 18 * * *"],
    ["Each weekday at 7am give me a market brief", "0 7 * * 1-5"],
    ["Every hour check the status page and report changes", "0 * * * *"],
    ["Every Friday at noon write a weekly recap", "0 12 * * 5"],
    ["Every month on the 15th, review my subscriptions", "0 9 15 * *"],
    ["every morning summarize my reading list", "0 8 * * *"],
    ["Write a short poem every evening", "0 18 * * *"],
    ["On Sundays at 10:15 plan the week ahead", "15 10 * * 0"],
    ["Monday to Friday at 12am back up the notes summary", "0 0 * * 1-5"],
    ["Chaque lundi à 9h, résume l'actualité IA de la semaine", "0 9 * * 1"],
    ["Tous les jours à 18h30 fais le point sur mes tâches", "30 18 * * *"],
    ["Du lundi au vendredi à 7h, prépare une revue de presse", "0 7 * * 1-5"],
    ["Toutes les heures, vérifie la page de statut", "0 * * * *"],
    ["Chaque mois le 1er, fais le bilan des dépenses", "0 9 1 * *"],
    ["Tous les vendredis à midi, rédige un récap", "0 12 * * 5"],
    ["Chaque matin, résume mes newsletters", "0 8 * * *"],
    ["En semaine à 8 h 15, liste les réunions du jour", "15 8 * * 1-5"],
    ["Tous les dimanches à minuit, archive les notes", "0 0 * * 0"],
  ];

  it.each(cases)("%s → %s", (input, cron) => {
    const result = draft(input);
    expect(result.draft.cronExpression).toBe(cron);
    expect(normalizeCronExpression(result.draft.cronExpression)).toBe(cron);
  });
});

describe("parseWorkflowRequest: task and name", () => {
  it("keeps the task without the schedule words", () => {
    const { draft: d } = draft("Every Monday at 9am, summarize the latest AI news");
    expect(d.prompt).toBe("Summarize the latest AI news");
    expect(d.name).toBe("Summarize the latest AI news");
  });

  it("keeps a trailing task and French accents", () => {
    const { draft: d } = draft("Chaque lundi à 9h, résume l'actualité IA de la semaine");
    expect(d.prompt).toBe("Résume l'actualité IA de la semaine");
  });

  it("works when the schedule comes last", () => {
    const { draft: d } = draft("Write a short poem every evening");
    expect(d.prompt).toBe("Write a short poem");
  });

  it("caps the name at six words", () => {
    const { draft: d } = draft("Daily: summarize the five most discussed papers on arXiv in machine learning");
    expect(d.name).toBe("Summarize the five most discussed papers");
    expect(d.prompt).toContain("machine learning");
  });

  it("describes the schedule in plain English", () => {
    expect(draft("Every Monday at 9am, summarize AI news").schedule).toBe("Every Monday at 09:00");
  });
});

describe("parseWorkflowRequest: refusals", () => {
  it("asks for a schedule when there is none", () => {
    expect(parseWorkflowRequest("Summarize the latest AI news")).toEqual({ ok: false, missing: ["schedule"] });
  });

  it("asks for a task when there is only a schedule", () => {
    expect(parseWorkflowRequest("every Monday at 9am")).toEqual({ ok: false, missing: ["task"] });
  });

  it("asks for both on empty input", () => {
    expect(parseWorkflowRequest("   ")).toEqual({ ok: false, missing: ["schedule", "task"] });
  });

  it("refuses a day of month the scheduler cannot run every month", () => {
    expect(parseWorkflowRequest("every month on the 31st, pay rent reminder").ok).toBe(false);
  });

  it("does not read 'monday' inside another word or a bare hour count as a time", () => {
    const result = draft("Every day summarize the last 24h of news");
    expect(result.draft.cronExpression).toBe("0 9 * * *");
    expect(result.draft.prompt).toContain("24h");
  });
});

describe("describeCron", () => {
  it.each([
    ["0 8 * * *", "Every day at 08:00"],
    ["0 9 * * 1", "Every Monday at 09:00"],
    ["0 * * * *", "Every hour, on the hour"],
    ["0 7 * * 1-5", "Every weekday (Mon–Fri) at 07:00"],
    ["30 9 15 * *", "On the 15th of every month at 09:30"],
    ["0 9 * * 7", "Every Sunday at 09:00"],
  ])("%s → %s", (cron, text) => {
    expect(describeCron(cron)).toBe(text);
  });

  it("returns null for shapes it does not know", () => {
    expect(describeCron("*/15 * * * *")).toBeNull();
    expect(describeCron("0 9 * 1 *")).toBeNull();
    expect(describeCron("nonsense")).toBeNull();
  });
});
