/**
 * Turns a plain-language request ("every Monday at 9am, summarize AI news",
 * "chaque lundi à 9h, résume l'actualité IA") into a draft Autopilot workflow:
 * a name, a prompt and a 5-field cron expression. Deterministic rules, no model
 * call. The draft only fills the form: the user reviews it before anything is
 * created, and a new workflow still starts in observe mode.
 */

import { inEnglish, type Translate } from "@/lib/i18n/translate";

export type WorkflowDraft = {
  name: string;
  prompt: string;
  cronExpression: string;
};

export type ParseWorkflowResult =
  | { ok: true; draft: WorkflowDraft; schedule: string }
  | { ok: false; missing: Array<"schedule" | "task">; unsupportedMonthDay?: number };

const DAYS: Array<{ dow: number; en: string; fr: string }> = [
  { dow: 0, en: "sunday", fr: "dimanche" },
  { dow: 1, en: "monday", fr: "lundi" },
  { dow: 2, en: "tuesday", fr: "mardi" },
  { dow: 3, en: "wednesday", fr: "mercredi" },
  { dow: 4, en: "thursday", fr: "jeudi" },
  { dow: 5, en: "friday", fr: "vendredi" },
  { dow: 6, en: "saturday", fr: "samedi" },
];

/** The name of a workflow whose request gives none. In English here, translated by the page. */
export const UNNAMED_WORKFLOW = "Scheduled task";

const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;

type Frequency =
  | { kind: "hourly" }
  | { kind: "everyNHours"; hours: number }
  | { kind: "daily"; defaultHour: number; period?: "evening" | "night" }
  | { kind: "weekdays" }
  | { kind: "weekly"; days: number[] }
  | { kind: "monthly"; day: number };

type Match = { start: number; end: number };

/** Lowercase and strip accents character by character, so indexes stay aligned with the input. */
function fold(text: string): string {
  return Array.from(text, (ch) => {
    // Keep "à" apart from the English article "a": "à 9h" is a time, "a 2h workshop" is not.
    if (ch === "à" || ch === "À") return "à";
    const base = ch.normalize("NFD")[0] ?? ch;
    const lower = (base.length === ch.length ? base : ch).toLowerCase();
    return lower.length === ch.length ? lower : ch;
  }).join("");
}

function find(folded: string, pattern: RegExp): (Match & { groups: string[] }) | null {
  const m = pattern.exec(folded);
  if (!m) return null;
  return { start: m.index, end: m.index + m[0].length, groups: m.slice(1) };
}

function findAll(folded: string, pattern: RegExp): Array<Match & { groups: string[] }> {
  const global = new RegExp(pattern.source, pattern.flags.includes("g") ? pattern.flags : `${pattern.flags}g`);
  return Array.from(folded.matchAll(global), (m) => ({
    start: m.index ?? 0,
    end: (m.index ?? 0) + m[0].length,
    groups: m.slice(1),
  }));
}

const W = "(?<![\\p{L}\\d])";
const E = "(?![\\p{L}\\d])";
const re = (body: string) => new RegExp(`${W}(?:${body})${E}`, "iu");

const DAY_EN = DAYS.map((d) => d.en).join("|");
const DAY_FR = DAYS.map((d) => d.fr).join("|");

function daysIn(folded: string, match: Match): number[] {
  const slice = folded.slice(match.start, match.end);
  const days = DAYS.filter((d) => re(`${d.en}s?|${d.fr}s?`).test(slice)).map((d) => d.dow);
  return days;
}

function weekly(folded: string, body: string): { frequency: Frequency; match: Match } | null {
  const match = find(folded, re(body));
  if (!match) return null;
  const days = daysIn(folded, match);
  return days.length ? { frequency: { kind: "weekly", days }, match } : null;
}

/** Day 29–31 does not exist every month: the user is told so instead of "add a schedule". */
class UnsupportedMonthDay extends Error {
  constructor(readonly day: number) {
    super(`unsupported day of month: ${day}`);
  }
}

function findFrequency(folded: string): { frequency: Frequency; match: Match } | null {
  const everyN = find(folded, re("every (\\d{1,2}) hours|toutes les (\\d{1,2}) ?(?:heures|h)"));
  if (everyN) {
    const hours = Number(everyN.groups.find((g) => g !== undefined));
    if ([2, 3, 4, 6, 8, 12].includes(hours)) return { frequency: { kind: "everyNHours", hours }, match: everyN };
    return null;
  }

  const hourly = find(folded, re("every hour|each hour|hourly|toutes les heures|chaque heure"));
  if (hourly) return { frequency: { kind: "hourly" }, match: hourly };

  const weekdays = find(
    folded,
    re(
      "(?:every|each|on) weekdays?|monday (?:to|through|-) friday|from monday to friday|en semaine|chaque jour de (?:la )?semaine|tous les jours de (?:la )?semaine|du lundi au vendredi",
    ),
  );
  if (weekdays) return { frequency: { kind: "weekdays" }, match: weekdays };

  // "every Monday and Thursday", "chaque lundi et jeudi", "tous les lundis, mercredis et vendredis"
  const strongWeekly = weekly(
    folded,
    `(?:every|each) (?:${DAY_EN})s?(?:(?:, ?| and | & |, and )(?:${DAY_EN})s?)*` +
      `|(?:chaque|tous les) (?:${DAY_FR})s?(?:(?:, ?| et )(?:le |les )?(?:${DAY_FR})s?)*`,
  );
  if (strongWeekly) return strongWeekly;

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
    throw new UnsupportedMonthDay(day);
  }

  const night = find(folded, re("every night|each night|nightly|chaque nuit|toutes les nuits"));
  if (night) return { frequency: { kind: "daily", defaultHour: 22, period: "night" }, match: night };

  const evening = find(folded, re("every evening|each evening|chaque soir|tous les soirs"));
  if (evening) return { frequency: { kind: "daily", defaultHour: 18, period: "evening" }, match: evening };

  const morning = find(folded, re("every morning|each morning|chaque matin|tous les matins"));
  if (morning) return { frequency: { kind: "daily", defaultHour: 8 }, match: morning };

  const daily = find(
    folded,
    re("every day|each day|daily|everyday|chaque jour|tous les jours|quotidiennement|chaque journee"),
  );
  if (daily) return { frequency: { kind: "daily", defaultHour: 9 }, match: daily };

  // Weak forms last, so "every day, … on Monday" or "every day, … weekdays traffic" stays daily.
  // A named day comes before a bare "weekdays": "On Mondays, review weekdays traffic" is weekly.
  const weakWeekly = weekly(folded, `on (?:${DAY_EN})s?|(?:${DAY_EN})s|le (?:${DAY_FR})|les (?:${DAY_FR})s`);
  if (weakWeekly) return weakWeekly;
  const weakWeekdays = find(folded, re("weekdays"));
  if (weakWeekdays) return { frequency: { kind: "weekdays" }, match: weakWeekdays };
  return null;
}

// `bare`: an hour without am/pm or "h" ("at 3", "7:30"), which a part of the day may move to the
// afternoon or the evening.
type TimeMatch = { hour: number; minute: number; match: Match; bare?: boolean };

// What may sit between the schedule and its time: a part of the day and a lead-in word
// ("every Monday morning at 7am", "chaque lundi a 18h" typed without the accent).
const GAP = new RegExp(
  "^[\\s,]*(?:(?:in the |le |l')?(?:morning|afternoon|evening|night|matin|soir|apres-midi|après-midi)[\\s,]*)?(?:(?:at|a|à|vers|around)[\\s]+)?$",
  "u",
);

/** Only spaces, commas, a part of the day or a lead-in word between the two matches. */
function adjacent(a: Match, b: Match, folded: string): boolean {
  const [first, second] = a.start <= b.start ? [a, b] : [b, a];
  if (second.start < first.end) return false;
  return GAP.test(folded.slice(first.end, second.start));
}

function findTime(folded: string, near: Match | null, period?: "evening" | "night"): TimeMatch | null {
  // An English hour without am/pm: "every evening at 9" is 21:00; "every night at 11" is 23:00, but
  // "every night at 2" stays 02:00 and "every night at 12" is midnight.
  const shift = (hour: number, p: "afternoon" | "evening" | "night" | undefined) => {
    if (p === "afternoon" || p === "evening") return hour >= 1 && hour <= 11 ? hour + 12 : hour;
    if (p === "night") return hour === 12 ? 0 : hour >= 6 && hour <= 11 ? hour + 12 : hour;
    return hour;
  };
  const candidates: TimeMatch[] = [];

  for (const m of findAll(folded, re("(?:at |à )?(?:noon|midday|midi)"))) candidates.push({ hour: 12, minute: 0, match: m });
  for (const m of findAll(folded, re("(?:at |à )?(?:midnight|minuit)"))) candidates.push({ hour: 0, minute: 0, match: m });

  // à 9h, vers 9h30, 18 h 15 (French). Without "à"/"vers", "8h" is usually a duration ("les 8h de
  // réunion", "the last 12h"): only read it as the time right after the schedule ("chaque jour 9h").
  // "N heures" is a duration unless a lead-in comes first ("à", "a" typed without the accent, "at"):
  // "chaque lundi 8 heures de réunion à résumer" keeps its sentence.
  for (const m of findAll(folded, re("(à |vers |a |at )?(\\d{1,2}) ?(heures?|h)(?: ?(\\d{2}))?(?!\\d)"))) {
    const hour = Number(m.groups[1]);
    const minute = m.groups[3] ? Number(m.groups[3]) : 0;
    if (hour > 23 || minute > 59) continue;
    const words = m.groups[2] !== "h";
    if (words && m.groups[0] === undefined) continue;
    // "a 2h" is often "il y a 2h": with "h", a bare "a" is no lead-in (it may still sit in the gap
    // right after the schedule: "chaque lundi a 18h").
    const leadIn = m.groups[0] !== undefined && (words || m.groups[0] !== "a ");
    const rightAfterSchedule = near !== null && m.start >= near.end && adjacent(m, near, folded);
    if (leadIn || rightAfterSchedule) candidates.push({ hour, minute, match: m });
  }

  // 9am, 9 pm, 9:30am
  for (const m of findAll(folded, re("(?:at |around )?(\\d{1,2})(?::(\\d{2}))? ?(am|pm|a\\.m\\.|p\\.m\\.)"))) {
    let hour = Number(m.groups[0]);
    const minute = m.groups[1] ? Number(m.groups[1]) : 0;
    const pm = m.groups[2].startsWith("p");
    if (hour < 1 || hour > 12 || minute > 59) continue;
    if (pm && hour !== 12) hour += 12;
    if (!pm && hour === 12) hour = 0;
    candidates.push({ hour, minute, match: m });
  }

  // 18:30, at 9:30
  for (const m of findAll(folded, re("(at |à )?(\\d{1,2}):(\\d{2})"))) {
    const raw = Number(m.groups[1]);
    const minute = Number(m.groups[2]);
    if (raw > 23 || minute > 59) continue;
    candidates.push({ hour: raw, minute, match: m, bare: m.groups[0] !== "à " });
  }

  // "at 9" is too common in tasks ("the top stories at 10 sites"): only right next to the schedule.
  if (near) {
    for (const m of findAll(folded, re("(?:at|around) (\\d{1,2})(?![\\d:])"))) {
      const hour = Number(m.groups[0]);
      if (hour <= 23 && adjacent(m, near, folded)) candidates.push({ hour, minute: 0, match: m, bare: true });
    }
  }

  // Only a time right next to the schedule ("every Monday at 9am", "at 9am every Monday", "tous les
  // lundis à 9h") is the run time. Elsewhere it belongs to the task ("check the 9am meeting") and stays.
  const nextToSchedule = candidates.filter((c) => near !== null && adjacent(c.match, near, folded));
  if (!nextToSchedule.length || !near) return null;
  nextToSchedule.sort((a, b) => a.match.start - b.match.start);
  // Overlapping readings of one time ("at 9" and "9 heures 30"): keep the longest, so no piece of
  // the time ("heures 30") is left in the prompt.
  let chosen = nextToSchedule[0];
  for (const c of nextToSchedule) {
    if (c.match.start < chosen.match.end && c.match.end > chosen.match.end) chosen = c;
  }
  // Take the words in between ("morning", "a") out of the prompt with the time.
  const match =
    chosen.match.start >= near.end
      ? { start: near.end, end: chosen.match.end }
      : { start: chosen.match.start, end: near.start };
  // "every Monday afternoon at 3" is 15:00: the part of the day between the schedule and a bare
  // hour moves it, as "every evening at 9" does.
  const between = folded.slice(Math.min(near.end, chosen.match.end), Math.max(near.start, chosen.match.start));
  const gapPeriod = /afternoon|apres-midi|après-midi/u.test(between)
    ? "afternoon"
    : /evening|soir/u.test(between)
      ? "evening"
      : /night|nuit/u.test(between)
        ? "night"
        : undefined;
  const hour = chosen.bare ? shift(chosen.hour, period ?? gapPeriod) : chosen.hour;
  return { hour, minute: chosen.minute, match };
}

const PART_OF_DAY_HOUR: Array<[RegExp, number]> = [
  [/^(?:morning|matin)$/u, 8],
  [/^(?:afternoon|apres-midi|après-midi)$/u, 14],
  [/^(?:evening|soir)$/u, 18],
  [/^(?:night|nuit)$/u, 22],
];

// Nouns an English part of the day qualifies ("morning news", "night shift"): there the word belongs
// to the task. Words that are also common commands ("review", "update", "run") are left out, so
// "every Monday morning review the board" still runs in the morning.
const QUALIFIED_NOUNS =
  "news|shift|shifts|routine|briefing|summary|summaries|standup|stand-up|meeting|meetings|digest|newsletter|recap|journal|pages|workout|prayers?|coffee|edition|show|commute|reading|walk|snack|class|classes|meds|medication|pills";

/**
 * A part of the day right after the schedule, when no time was given ("every Monday morning plan
 * the week"). In "every day morning news summary" the word qualifies the noun after it and stays
 * in the task.
 */
function findPartOfDay(folded: string, near: Match): { hour: number; match: Match } | null {
  const m = new RegExp(
    `^[\\s,]*(?:in the |le |l')?(morning|afternoon|evening|night|matin|soir|apres-midi|après-midi|nuit)(?![\\p{L}\\d])(?!\\s+(?:${QUALIFIED_NOUNS})(?![\\p{L}\\d]))`,
    "u",
  ).exec(
    folded.slice(near.end),
  );
  if (!m) return null;
  const hour = PART_OF_DAY_HOUR.find(([re]) => re.test(m[1]))?.[1];
  if (hour === undefined) return null;
  return { hour, match: { start: near.end, end: near.end + m[0].length } };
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
  // Punctuation alone ("every Monday at 9am?") is no task.
  if (!/[\p{L}\d]/u.test(task)) return "";
  return task[0].toUpperCase() + task.slice(1);
}

function nameFromTask(task: string): string {
  const words = task.replace(/[.!?]+$/, "").split(/\s+/).slice(0, 6).join(" ").trim();
  if (!words) return UNNAMED_WORKFLOW;
  const name = words.length > 60 ? `${words.slice(0, 60).trimEnd()}…` : words;
  return name[0].toUpperCase() + name.slice(1);
}

function cronFor(frequency: Frequency, time: { hour: number; minute: number } | null): string {
  if (frequency.kind === "hourly") return "0 * * * *";
  if (frequency.kind === "everyNHours") return `0 */${frequency.hours} * * *`;
  const hour = time?.hour ?? (frequency.kind === "daily" ? frequency.defaultHour : 9);
  const minute = time?.minute ?? 0;
  if (frequency.kind === "daily") return `${minute} ${hour} * * *`;
  if (frequency.kind === "weekdays") return `${minute} ${hour} * * 1-5`;
  if (frequency.kind === "weekly") return `${minute} ${hour} * * ${[...frequency.days].sort().join(",")}`;
  return `${minute} ${hour} ${frequency.day} * *`;
}

export function parseWorkflowRequest(input: string): ParseWorkflowResult {
  const text = input.replace(/\s+/g, " ").trim().slice(0, 4000);
  const folded = fold(text);

  let found: ReturnType<typeof findFrequency>;
  try {
    found = findFrequency(folded);
  } catch (error) {
    if (error instanceof UnsupportedMonthDay) return { ok: false, missing: [], unsupportedMonthDay: error.day };
    throw error;
  }
  // "every hour at 9am" has no time of day to set: the words stay in the prompt for the user to see.
  const time = found && found.frequency.kind !== "everyNHours" && found.frequency.kind !== "hourly"
      ? findTime(folded, found.match, found.frequency.kind === "daily" ? found.frequency.period : undefined)
      : null;
  // "every Monday morning, plan the week": no time, but the part of the day sets the hour and leaves
  // the prompt with the schedule.
  const partOfDay = found && !time && found.frequency.kind !== "everyNHours" && found.frequency.kind !== "hourly"
      ? findPartOfDay(folded, found.match)
      : null;
  const matches: Match[] = [];
  if (found) matches.push(found.match);
  if (time) matches.push(time.match);
  if (partOfDay) matches.push(partOfDay.match);
  const task = cleanTask(cut(text, matches));

  const missing: Array<"schedule" | "task"> = [];
  if (!found) missing.push("schedule");
  if (!task) missing.push("task");
  if (!found || !task) return { ok: false, missing };

  const cronExpression = cronFor(found.frequency, time ?? (partOfDay && { hour: partOfDay.hour, minute: 0 }));
  return {
    ok: true,
    draft: { name: nameFromTask(task), prompt: task, cronExpression },
    schedule: describeCron(cronExpression) ?? cronExpression,
  };
}

function hhmm(hour: number, minute: number): string {
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

function ordinal(n: number, t: Translate): string {
  if (n === 1) return t("1st");
  if (n % 10 === 1 && n !== 11) return t("{n}st", { n });
  if (n % 10 === 2 && n !== 12) return t("{n}nd", { n });
  if (n % 10 === 3 && n !== 13) return t("{n}rd", { n });
  return t("{n}th", { n });
}

/** Plain reading of the cron shapes this page produces, in the language of `t`; null for anything else. */
export function describeCron(expression: string, t: Translate = inEnglish): string | null {
  const parts = expression.trim().split(/\s+/);
  if (parts.length !== 5) return null;
  const [min, hour, dom, month, dow] = parts;
  const num = (v: string, max: number) => (/^\d{1,2}$/.test(v) && Number(v) <= max ? Number(v) : null);
  const m = num(min, 59);
  if (m === null || month !== "*") return null;

  const step = /^\*\/(\d{1,2})$/.exec(hour);
  if (step && m === 0 && dom === "*" && dow === "*" && Number(step[1]) >= 2 && Number(step[1]) <= 23) {
    return t("Every {n} hours, on the hour", { n: Number(step[1]) });
  }
  if (step) return null;
  if (hour === "*" && dom === "*" && dow === "*") {
    return m === 0
      ? t("Every hour, on the hour")
      : t("Every hour at :{minutes}", { minutes: String(m).padStart(2, "0") });
  }
  const h = num(hour, 23);
  if (h === null) return null;
  const time = hhmm(h, m);
  if (dom === "*" && dow === "*") return t("Every day at {time}", { time });
  if (dom === "*" && dow === "1-5") return t("Every weekday (Mon–Fri) at {time}", { time });
  const d = num(dow, 7);
  if (dom === "*" && d !== null) return t("Every {days} at {time}", { days: t(DAY_NAMES[d % 7]), time });
  if (dom === "*" && /^\d(,\d)+$/.test(dow) && dow.split(",").every((v) => Number(v) <= 7)) {
    const names = dow.split(",").map((v) => t(DAY_NAMES[Number(v) % 7]));
    const days = t("{days} and {day}", { days: names.slice(0, -1).join(", "), day: names[names.length - 1] });
    return t("Every {days} at {time}", { days, time });
  }
  const day = num(dom, 31);
  if (dow === "*" && day !== null && day >= 1) return t("On the {day} of every month at {time}", { day: ordinal(day, t), time });
  return null;
}
