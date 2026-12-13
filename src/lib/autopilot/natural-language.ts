/**
 * Turns a plain-language request ("every Monday at 9am, summarize AI news",
 * "chaque lundi à 9h, résume l'actualité IA") into a draft Autopilot workflow:
 * a name, a prompt and a 5-field cron expression. Deterministic rules, no model
 * call. The draft only fills the form: the user reviews it before anything is
 * created, and a new workflow still starts in observe mode.
 */

export type WorkflowDraft = {
  name: string;
  prompt: string;
  cronExpression: string;
};

export type ParseWorkflowResult =
  | { ok: true; draft: WorkflowDraft; schedule: string }
  | { ok: false; missing: Array<"schedule" | "task"> };

const DAYS: Array<{ dow: number; en: string; fr: string }> = [
  { dow: 0, en: "sunday", fr: "dimanche" },
  { dow: 1, en: "monday", fr: "lundi" },
  { dow: 2, en: "tuesday", fr: "mardi" },
  { dow: 3, en: "wednesday", fr: "mercredi" },
  { dow: 4, en: "thursday", fr: "jeudi" },
  { dow: 5, en: "friday", fr: "vendredi" },
  { dow: 6, en: "saturday", fr: "samedi" },
];

const DAY_NAMES_EN = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

type Frequency =
  | { kind: "hourly" }
  | { kind: "daily"; defaultHour: number }
  | { kind: "weekdays" }
  | { kind: "weekly"; dow: number }
  | { kind: "monthly"; day: number };

type Match = { start: number; end: number };

/** Lowercase and strip accents character by character, so indexes stay aligned with the input. */
function fold(text: string): string {
  return Array.from(text, (ch) => {
    const base = ch.normalize("NFD")[0] ?? ch;
    return base.length === ch.length ? base.toLowerCase() : ch.toLowerCase();
  }).join("");
}

function find(folded: string, pattern: RegExp): (Match & { groups: string[] }) | null {
  const m = pattern.exec(folded);
  if (!m) return null;
  return { start: m.index, end: m.index + m[0].length, groups: m.slice(1) };
}

const W = "(?<![\\p{L}\\d])";
const E = "(?![\\p{L}\\d])";
const re = (body: string) => new RegExp(`${W}(?:${body})${E}`, "iu");

function findFrequency(folded: string): { frequency: Frequency; match: Match } | null {
  const hourly = find(folded, re("every hour|each hour|hourly|toutes les heures|chaque heure"));
  if (hourly) return { frequency: { kind: "hourly" }, match: hourly };

  const weekdays = find(
    folded,
    re(
      "(?:every|each|on) weekdays?|weekdays|monday (?:to|through|-) friday|from monday to friday|en semaine|chaque jour de (?:la )?semaine|tous les jours de (?:la )?semaine|du lundi au vendredi",
    ),
  );
  if (weekdays) return { frequency: { kind: "weekdays" }, match: weekdays };

  for (const day of DAYS) {
    const weekly = find(
      folded,
      re(`(?:every|each|on) ${day.en}s?|${day.en}s|(?:chaque|le) ${day.fr}|tous les ${day.fr}s`),
    );
    if (weekly) return { frequency: { kind: "weekly", dow: day.dow }, match: weekly };
  }

  const monthly = find(
    folded,
    re(
      "(?:every|each) month(?: on the (\\d{1,2})(?:st|nd|rd|th)?)?|monthly(?: on the (\\d{1,2})(?:st|nd|rd|th)?)?|(?:chaque|tous les) mois(?: le (\\d{1,2})(?:er)?)?|le (\\d{1,2})(?:er)? (?:de )?chaque mois|on the (\\d{1,2})(?:st|nd|rd|th)? of (?:every|each) month",
    ),
  );
  if (monthly) {
    const raw = monthly.groups.find((g) => g !== undefined);
    const day = raw ? Number(raw) : 1;
    if (day >= 1 && day <= 28) return { frequency: { kind: "monthly", day }, match: monthly };
    return null;
  }

  const evening = find(folded, re("every evening|each evening|every night|chaque soir|tous les soirs"));
  if (evening) return { frequency: { kind: "daily", defaultHour: 18 }, match: evening };

  const morning = find(folded, re("every morning|each morning|chaque matin|tous les matins"));
  if (morning) return { frequency: { kind: "daily", defaultHour: 8 }, match: morning };

  const daily = find(
    folded,
    re("every day|each day|daily|everyday|chaque jour|tous les jours|quotidiennement|chaque journee"),
  );
  if (daily) return { frequency: { kind: "daily", defaultHour: 9 }, match: daily };

  return null;
}

function findTime(folded: string): { hour: number; minute: number; match: Match } | null {
  const noon = find(folded, re("(?:at |a )?(?:noon|midday|midi)"));
  if (noon) return { hour: 12, minute: 0, match: noon };
  const midnight = find(folded, re("(?:at |a )?(?:midnight|minuit)"));
  if (midnight) return { hour: 0, minute: 0, match: midnight };

  // 9h, 9h30, 18 h 15 (French)
  const fr = find(folded, re("(?:a |vers )?(\\d{1,2}) ?h ?(\\d{2})?"));
  if (fr) {
    const hour = Number(fr.groups[0]);
    const minute = fr.groups[1] ? Number(fr.groups[1]) : 0;
    if (hour <= 23 && minute <= 59) return { hour, minute, match: fr };
  }

  // 9am, 9 pm, 9:30am, at 9:30, at 9
  const en = find(folded, re("(?:at |around )?(\\d{1,2})(?::(\\d{2}))? ?(am|pm|a\\.m\\.|p\\.m\\.)"));
  if (en) {
    let hour = Number(en.groups[0]);
    const minute = en.groups[1] ? Number(en.groups[1]) : 0;
    const pm = en.groups[2].startsWith("p");
    if (hour >= 1 && hour <= 12 && minute <= 59) {
      if (pm && hour !== 12) hour += 12;
      if (!pm && hour === 12) hour = 0;
      return { hour, minute, match: en };
    }
  }

  const clock = find(folded, re("(?:at |a )?(\\d{1,2}):(\\d{2})"));
  if (clock) {
    const hour = Number(clock.groups[0]);
    const minute = Number(clock.groups[1]);
    if (hour <= 23 && minute <= 59) return { hour, minute, match: clock };
  }

  const bare = find(folded, re("at (\\d{1,2})"));
  if (bare) {
    const hour = Number(bare.groups[0]);
    if (hour <= 23) return { hour, minute: 0, match: bare };
  }

  return null;
}

function cut(text: string, matches: Match[]): string {
  let result = text;
  for (const m of [...matches].sort((a, b) => b.start - a.start)) {
    result = `${result.slice(0, m.start)} ${result.slice(m.end)}`;
  }
  return result;
}

function cleanTask(text: string): string {
  let task = text.replace(/\s+/g, " ").trim();
  // Leading and trailing connectors left behind by the schedule ("…, summarize", "remind me to").
  task = task.replace(/^[\s,;:.\-–—]+|[\s,;:\-–—]+$/g, "");
  task = task.replace(/^(?:and|then|please|et|puis|stp|s'il te plait|s'il te plaît)\s+/i, "");
  task = task.replace(/\s+([,;:.!?])/g, "$1").replace(/^[\s,;:.\-–—]+/, "").trim();
  return task ? task[0].toUpperCase() + task.slice(1) : "";
}

function nameFromTask(task: string): string {
  const words = task.replace(/[.!?]+$/, "").split(/\s+/).slice(0, 6).join(" ");
  const name = words.length > 60 ? `${words.slice(0, 60).trimEnd()}…` : words;
  return name[0].toUpperCase() + name.slice(1);
}

function cronFor(frequency: Frequency, time: { hour: number; minute: number } | null): string {
  if (frequency.kind === "hourly") return `${time?.minute ?? 0} * * * *`;
  const hour = time?.hour ?? (frequency.kind === "daily" ? frequency.defaultHour : 9);
  const minute = time?.minute ?? 0;
  if (frequency.kind === "daily") return `${minute} ${hour} * * *`;
  if (frequency.kind === "weekdays") return `${minute} ${hour} * * 1-5`;
  if (frequency.kind === "weekly") return `${minute} ${hour} * * ${frequency.dow}`;
  return `${minute} ${hour} ${frequency.day} * *`;
}

export function parseWorkflowRequest(input: string): ParseWorkflowResult {
  const text = input.replace(/\s+/g, " ").trim().slice(0, 4000);
  const folded = fold(text);

  const found = findFrequency(folded);
  const time = findTime(folded);
  const matches: Match[] = [];
  if (found) matches.push(found.match);
  if (time && !(found && time.match.start < found.match.end && time.match.end > found.match.start)) {
    matches.push(time.match);
  }
  const task = cleanTask(cut(text, matches));

  const missing: Array<"schedule" | "task"> = [];
  if (!found) missing.push("schedule");
  if (!task) missing.push("task");
  if (!found || !task) return { ok: false, missing };

  const cronExpression = cronFor(found.frequency, time);
  return {
    ok: true,
    draft: { name: nameFromTask(task), prompt: task, cronExpression },
    schedule: describeCron(cronExpression) ?? cronExpression,
  };
}

function hhmm(hour: number, minute: number): string {
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

function ordinal(n: number): string {
  const suffix = n % 10 === 1 && n !== 11 ? "st" : n % 10 === 2 && n !== 12 ? "nd" : n % 10 === 3 && n !== 13 ? "rd" : "th";
  return `${n}${suffix}`;
}

/** Plain-English reading of the cron shapes this page produces; null for anything else. */
export function describeCron(expression: string): string | null {
  const parts = expression.trim().split(/\s+/);
  if (parts.length !== 5) return null;
  const [min, hour, dom, month, dow] = parts;
  const num = (v: string, max: number) => (/^\d{1,2}$/.test(v) && Number(v) <= max ? Number(v) : null);
  const m = num(min, 59);
  if (m === null || month !== "*") return null;

  if (hour === "*" && dom === "*" && dow === "*") {
    return m === 0 ? "Every hour, on the hour" : `Every hour at :${String(m).padStart(2, "0")}`;
  }
  const h = num(hour, 23);
  if (h === null) return null;
  const at = `at ${hhmm(h, m)}`;
  if (dom === "*" && dow === "*") return `Every day ${at}`;
  if (dom === "*" && dow === "1-5") return `Every weekday (Mon–Fri) ${at}`;
  const d = num(dow, 7);
  if (dom === "*" && d !== null) return `Every ${DAY_NAMES_EN[d % 7]} ${at}`;
  const day = num(dom, 31);
  if (dow === "*" && day !== null && day >= 1) return `On the ${ordinal(day)} of every month ${at}`;
  return null;
}
