import type { WorkflowDraft } from "@/lib/autopilot/natural-language";
import { inEnglish, type Message, type Translate } from "@/lib/i18n/translate";

/**
 * Ready-made workflows offered when the user has none yet. Picking one only fills the form.
 * Autopilot has no tool and no access to the user's data (see tool-policy.ts), so each prompt
 * must work with writing alone, and must not lead the model to invent facts about the user.
 *
 * Due workflows are looked for once a day around midnight UTC, so the schedules name a day and
 * stay at midnight instead of promising an hour.
 */
export type WorkflowExample = { name: Message; description: Message; prompt: Message; cronExpression: string };

export const WORKFLOW_EXAMPLES: readonly WorkflowExample[] = [
  {
    name: "Client update",
    description: "A weekly email draft, with blanks for your facts.",
    prompt:
      "Write a weekly update email to a client, in under 150 words: what was done, what comes next, and what we need from them. Put every fact I must add in [brackets]. Do not invent any.",
    cronExpression: "0 0 * * 5",
  },
  {
    name: "Plan for the week",
    description: "A Monday outline: priorities, a risk, and one thing to drop.",
    prompt:
      "Write a short plan for the week for a small team: three priorities, one risk to watch, and one thing to drop. Put every fact I must add in [brackets]. Do not invent any.",
    cronExpression: "0 0 * * 1",
  },
  {
    name: "Post ideas",
    description: "Three LinkedIn post ideas every Wednesday.",
    prompt:
      "Suggest three short LinkedIn posts for a small web agency. For each, write the first line and the main point. Do not use figures, quotes or client names.",
    cronExpression: "0 0 * * 3",
  },
  {
    name: "Monthly review",
    description: "Ten questions to look back on the month.",
    prompt:
      "Write ten short questions that help a small team review the past month: clients, delivery, money, and what to change next month.",
    cronExpression: "0 0 1 * *",
  },
];

/** The form after picking an example: its three fields change, the rest (the timezone) stays. */
export function fillFromExample<Form extends WorkflowDraft>(
  form: Form,
  example: WorkflowExample,
  t: Translate = inEnglish,
): Form {
  const { name, prompt, cronExpression } = example;
  return { ...form, name: t(name), prompt: t(prompt), cronExpression };
}
