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
    ["Every Monday and Thursday at 9am, review the roadmap", "0 9 * * 1,4"],
    ["Tous les lundis, mercredis et vendredis à 8h, fais un point", "0 8 * * 1,3,5"],
    ["Every 6 hours, check the uptime report", "0 */6 * * *"],
    ["Toutes les 2 heures, vérifie la boîte de support", "0 */2 * * *"],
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

  it.each(["every Monday at 9am?", "every Monday at 9am !", "Chaque lundi à 9h …"])(
    "treats punctuation alone as no task: %s",
    (input) => {
      expect(parseWorkflowRequest(input)).toEqual({ ok: false, missing: ["task"] });
    },
  );

  it("asks for both on empty input", () => {
    expect(parseWorkflowRequest("   ")).toEqual({ ok: false, missing: ["schedule", "task"] });
  });

  it("says a day of month 29–31 is not supported instead of asking for a schedule", () => {
    expect(parseWorkflowRequest("every month on the 31st, pay rent reminder")).toEqual({
      ok: false,
      missing: [],
      unsupportedMonthDay: 31,
    });
  });

  it("does not read 'monday' inside another word or a bare hour count as a time", () => {
    const result = draft("Every day summarize the last 24h of news");
    expect(result.draft.cronExpression).toBe("0 9 * * *");
    expect(result.draft.prompt).toContain("24h");
  });
});

describe("parseWorkflowRequest: words in the task are not the schedule", () => {
  it("keeps a daily schedule when the task mentions a weekday", () => {
    const result = draft("Every day at 8am, prepare the notes for the meeting on Monday");
    expect(result.draft.cronExpression).toBe("0 8 * * *");
    expect(result.draft.prompt).toContain("on Monday");
  });

  it("keeps a daily schedule when a French task mentions a weekday", () => {
    const result = draft("Chaque jour à 7h, prépare l'ordre du jour de la réunion du lundi");
    expect(result.draft.cronExpression).toBe("0 7 * * *");
  });

  it("does not read a bare number in the task as the time", () => {
    const result = draft("Every Monday at 9am, summarize the top stories at 10 sites");
    expect(result.draft.cronExpression).toBe("0 9 * * 1");
    expect(result.draft.prompt).toBe("Summarize the top stories at 10 sites");
  });

  it("skips an invalid hour count and finds the real time later in the sentence", () => {
    const result = draft("Résume les 48h d'actualité, chaque jour à 8h");
    expect(result.draft.cronExpression).toBe("0 8 * * *");
    expect(result.draft.prompt).toContain("48h");
  });

  it("still accepts a weak weekday form when nothing stronger is there", () => {
    expect(draft("On Mondays at 10am, send the weekly plan").draft.cronExpression).toBe("0 10 * * 1");
  });

  it("refuses an every-N-hours step the scheduler would run unevenly", () => {
    expect(parseWorkflowRequest("every 5 hours, check the queue").ok).toBe(false);
  });
});

describe("parseWorkflowRequest: a duration in the task is not the time", () => {
  it.each([
    ["Every Monday at 9am, check the 3h forecast", "0 9 * * 1", "Check the 3h forecast"],
    ["Every day at 9am, summarize the last 8h of news", "0 9 * * *", "Summarize the last 8h of news"],
    ["Every day summarize the last 12h of news", "0 9 * * *", "Summarize the last 12h of news"],
    ["Chaque jour, résume les 8h de réunion", "0 9 * * *", "Résume les 8h de réunion"],
    ["Résume les 8h, chaque jour à 9h", "0 9 * * *", "Résume les 8h"],
    ["Every day at 18:30, list the 3h tasks", "30 18 * * *", "List the 3h tasks"],
  ])("%s → %s", (input, cron, prompt) => {
    const result = draft(input);
    expect(result.draft.cronExpression).toBe(cron);
    expect(result.draft.prompt).toBe(prompt);
  });

  it("does not read the English article 'a' as the French 'à'", () => {
    const result = draft("Every Monday, prepare a 2h workshop outline");
    expect(result.draft.cronExpression).toBe("0 9 * * 1");
    expect(result.draft.prompt).toBe("Prepare a 2h workshop outline");
  });

  it("still reads 'à 9h' when the accent is there, upper case included", () => {
    expect(draft("Chaque mardi à 9h, prépare un atelier de 2h").draft.cronExpression).toBe("0 9 * * 2");
    expect(draft("Chaque mardi À 14h30, fais le point").draft.cronExpression).toBe("30 14 * * 2");
  });

  it("still reads a French hour right after the schedule", () => {
    expect(draft("Chaque jour 7h, résume mes mails").draft.cronExpression).toBe("0 7 * * *");
  });
});

describe("parseWorkflowRequest: a time away from the schedule belongs to the task", () => {
  it.each([
    ["Every Tuesday, check the 9am meeting", "0 9 * * 2", "Check the 9am meeting"],
    ["Every Tuesday, review the agenda of the 14:30 call", "0 9 * * 2", "Review the agenda of the 14:30 call"],
    ["Chaque mardi, prépare la réunion de 15h", "0 9 * * 2", "Prépare la réunion de 15h"],
    ["At 7am every Tuesday, check the 9am meeting", "0 7 * * 2", "Check the 9am meeting"],
  ])("%s → %s", (input, cron, prompt) => {
    const result = draft(input);
    expect(result.draft.cronExpression).toBe(cron);
    expect(result.draft.prompt).toBe(prompt);
  });
});

describe("parseWorkflowRequest: evening and night hours without am/pm", () => {
  it.each([
    ["Every evening at 9, summarize my day", "0 21 * * *"],
    ["every night at 11, back up my notes summary", "0 23 * * *"],
    ["Every evening at 8:30, plan tomorrow", "30 20 * * *"],
    ["Every evening at 7pm, plan tomorrow", "0 19 * * *"],
    ["Every evening at 9am, plan tomorrow", "0 9 * * *"],
    ["Chaque soir à 21h, résume ma journée", "0 21 * * *"],
    ["Every day at 9, summarize the news", "0 9 * * *"],
  ])("%s → %s", (input, cron) => {
    expect(draft(input).draft.cronExpression).toBe(cron);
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
    ["0 9 * * 1,4", "Every Monday and Thursday at 09:00"],
    ["0 */6 * * *", "Every 6 hours, on the hour"],
  ])("%s → %s", (cron, text) => {
    expect(describeCron(cron)).toBe(text);
  });

  it("returns null for shapes it does not know", () => {
    expect(describeCron("*/15 * * * *")).toBeNull();
    expect(describeCron("0 9 * 1 *")).toBeNull();
    expect(describeCron("nonsense")).toBeNull();
  });
});

describe("follow-ups to the #130 review", () => {
  it("an explicit daily schedule wins over 'weekdays' inside the task", () => {
    const result = draft("Every day at 9am, review weekdays traffic");
    expect(result.draft.cronExpression).toBe("0 9 * * *");
    expect(result.draft.prompt).toBe("Review weekdays traffic");
  });

  it("bare 'weekdays' still works when nothing stronger is there", () => {
    expect(draft("Weekdays at 7am, send the market brief").draft.cronExpression).toBe("0 7 * * 1-5");
  });

  it.each([
    ["every night at 1, rotate the logs summary", "0 1 * * *"],
    ["every night at 2:30, compile the backup report", "30 2 * * *"],
    ["every night at 12, archive today's notes", "0 0 * * *"],
    ["every night at 11, back up my notes summary", "0 23 * * *"],
    ["every night, back up my notes summary", "0 22 * * *"],
    ["Every evening at 12, summarize the day", "0 12 * * *"],
  ])("night and evening hours: %s → %s", (input, cron) => {
    expect(draft(input).draft.cronExpression).toBe(cron);
  });

  it.each([
    ["Every Monday morning at 7am, plan the week", "0 7 * * 1", "Plan the week"],
    ["chaque lundi a 18h, fais le bilan", "0 18 * * 1", "Fais le bilan"],
    ["Chaque jour à 9 heures, résume mes mails", "0 9 * * *", "Résume mes mails"],
    ["Tous les jours à 9 heures 30, résume mes mails", "30 9 * * *", "Résume mes mails"],
    ["Chaque lundi soir à 20h, prépare la semaine", "0 20 * * 1", "Prépare la semaine"],
  ])("a time a few words after the schedule: %s → %s", (input, cron, prompt) => {
    const result = draft(input);
    expect(result.draft.cronExpression).toBe(cron);
    expect(result.draft.prompt).toBe(prompt);
  });

  it("keeps a French duration in hours that is not the run time", () => {
    const result = draft("Chaque lundi, résume les 8 heures de réunion");
    expect(result.draft.cronExpression).toBe("0 9 * * 1");
    expect(result.draft.prompt).toBe("Résume les 8 heures de réunion");
  });

  it("reports day 0 of the month as unsupported", () => {
    expect(parseWorkflowRequest("every month on the 0th, pay rent")).toEqual({
      ok: false,
      missing: [],
      unsupportedMonthDay: 0,
    });
  });

  it("'every hour at 9am' runs on the hour and leaves the time in the prompt", () => {
    const result = draft("Every hour at 9am, check the status page");
    expect(result.draft.cronExpression).toBe("0 * * * *");
    expect(result.draft.prompt).toContain("9am");
  });

  it.each(["0 9 * * 1,9", "0 9 * * 9,1", "0 */0 * * *", "0 */1 * * *", "0 */30 * * *"])(
    "describeCron returns null for an invalid or unusual cron: %s",
    (cron) => {
      expect(describeCron(cron)).toBeNull();
    },
  );
});

describe("parseWorkflowRequest: follow-ups to the #131 review", () => {
  it.each([
    ["every day at 9 heures 30, summarize the news", "30 9 * * *", "Summarize the news"],
    ["chaque jour à 9 heures 30 résume l'actu", "30 9 * * *", "Résume l'actu"],
    ["every night around 3 run the backup", "0 3 * * *", "Run the backup"],
    ["every day around 7 water the plants", "0 7 * * *", "Water the plants"],
    ["Every Monday morning, check the 9am meeting notes", "0 8 * * 1", "Check the 9am meeting notes"],
    ["every Friday afternoon, send the weekly report", "0 14 * * 5", "Send the weekly report"],
    ["chaque lundi matin, prépare la semaine", "0 8 * * 1", "Prépare la semaine"],
  ])("%s → %s", (input, cron, prompt) => {
    const result = parseWorkflowRequest(input);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.draft.cronExpression).toBe(cron);
    expect(result.draft.prompt).toBe(prompt);
  });

  it.each(["every day at 9:75 send the report", "every day at 25:00 send the report"])(
    "an impossible time is not half read: %s",
    (input) => {
      const result = parseWorkflowRequest(input);
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      // The default hour applies and the whole time stays in the prompt for the user to see.
      expect(result.draft.cronExpression).toBe("0 9 * * *");
      expect(result.draft.prompt).toMatch(/^At (9:75|25:00) send the report$/);
    },
  );
});

describe("parseWorkflowRequest: part of the day before a bare hour, and French durations", () => {
  it.each([
    ["Every Monday afternoon at 3, call mom", "0 15 * * 1", "Call mom"],
    ["Every Monday evening at 7, plan the week", "0 19 * * 1", "Plan the week"],
    ["Every Monday evening at 7:30, plan the week", "30 19 * * 1", "Plan the week"],
    ["Every Monday morning at 7, plan the week", "0 7 * * 1", "Plan the week"],
    ["Every Monday afternoon at 3am, check backups", "0 3 * * 1", "Check backups"],
    ["chaque lundi à 8 heures, résume la semaine", "0 8 * * 1", "Résume la semaine"],
    ["chaque lundi a 8 heures, résume la semaine", "0 8 * * 1", "Résume la semaine"],
  ])("%s → %s", (input, cron, prompt) => {
    const result = parseWorkflowRequest(input);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.draft.cronExpression).toBe(cron);
    expect(result.draft.prompt).toBe(prompt);
  });

  it("N heures without à is a duration and stays in the prompt", () => {
    const result = parseWorkflowRequest("Chaque lundi 8 heures de réunion à résumer");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.draft.cronExpression).toBe("0 9 * * 1");
    expect(result.draft.prompt).toBe("8 heures de réunion à résumer");
  });
});

describe("parseWorkflowRequest: part-of-day words in the task, named days before weekdays", () => {
  it.each([
    ["Every day morning news summary", "0 9 * * *", "Morning news summary"],
    ["Every Monday night shift report summary", "0 9 * * 1", "Night shift report summary"],
    ["Every Monday morning check the 9am meeting notes", "0 8 * * 1", "Check the 9am meeting notes"],
    ["Every Monday morning plan the week", "0 8 * * 1", "Plan the week"],
    ["chaque lundi matin prépare la semaine", "0 8 * * 1", "Prépare la semaine"],
    ["Every Friday evening review the board", "0 18 * * 5", "Review the board"],
    ["Every day evening newsletter draft", "0 9 * * *", "Evening newsletter draft"],
    ["Every Monday evening - plan the week", "0 18 * * 1", "Plan the week"],
    ["chaque lundi soir: fais le bilan", "0 18 * * 1", "Fais le bilan"],
    ["Write my journal every Friday evening", "0 18 * * 5", "Write my journal"],
    ["On Mondays, review weekdays traffic", "0 9 * * 1", "Review weekdays traffic"],
    ["Review weekdays traffic on Mondays", "0 9 * * 1", "Review weekdays traffic"],
    ["Check the inbox weekdays at 8am", "0 8 * * 1-5", "Check the inbox"],
  ])("%s → %s", (input, cron, prompt) => {
    const result = parseWorkflowRequest(input);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.draft.cronExpression).toBe(cron);
    expect(result.draft.prompt).toBe(prompt);
  });
});
