import { readFileSync } from "node:fs";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { BASE_ERROR_CODES } from "better-auth";
import ts from "typescript";
import { describe, expect, it, vi } from "vitest";
import { LocaleProvider } from "@/components/LocaleProvider";
import { RealMessageBubble } from "@/components/agent/RealMessageBubble";
import { MOBILE_TABS, MobileTabBar } from "@/components/layout/MobileTabBar";
import { DailyLimits } from "@/components/settings/DailyLimits";
import { DeleteAccount } from "@/components/settings/DeleteAccount";
import { GithubRepoView } from "@/components/settings/GithubRepoPicker";
import { AppearancePanel, GeneralPanel, PrivacyPanel } from "@/components/settings/PreferencePanels";
import { BUILDER_INCOMPLETE_TEXT, CHAT_INCOMPLETE_TEXT, withNoticePart } from "@/lib/agent/incomplete-answer";
import { ASSISTANT_PENDING_TEXT, NON_RENDERABLE_ASSISTANT_FALLBACK_TEXT } from "@/lib/ai/assistant-message-utils";
import { conversationLoadErrorText } from "@/lib/chat/open-conversation";
import { FR } from "@/lib/i18n/fr";
import { ArtifactPreview } from "@/components/artifacts/ArtifactPreview";
import { ConnectGooglePanel } from "@/components/workspace/ConnectGooglePanel";
import { ApprovalDetail } from "@/components/approvals/ApprovalDetail";
import { ApprovalCard } from "@/components/autopilot/ApprovalCard";
import { WorkflowExamples } from "@/components/autopilot/WorkflowExamples";
import GlobalError from "@/app/error";
import LoginPage from "@/app/login/page";
import MissionsPage from "@/app/missions/page";
import { autopilotIncompleteText, type IncompleteReason } from "@/lib/agent/incomplete-answer";
import { describeCron, parseWorkflowRequest } from "@/lib/autopilot/natural-language";
import { approvalQuestion } from "@/lib/autopilot/pending-approvals";
import { RUN_IN_PROGRESS_MESSAGE, RUN_NOT_RECORDED_MESSAGE, RUNNING_TEXT, runNowToast } from "@/lib/autopilot/run-now";
import { refuseIfPolicyChanged } from "@/lib/autopilot/tool-policy";
import { FILE_NOT_SHARED_TEXT, imageNotSharedText } from "@/lib/chat/shared-message";
import { analyzeBundleReadiness } from "@/lib/builder/artifacts";
import { answerText, runText, sharedMediaText, systemText } from "@/lib/i18n/system-texts";
import { SharedMessageBody } from "@/components/agent/SharedMessageBody";
import { getErrorResponse } from "@/lib/observability/logging";
import { buildLoopGuardMessage, withLoopGuardNotice, type LoopStopReason } from "@/lib/agent/loop-guards";
import { TOOL_APPROVAL_ALREADY_ANSWERED_MESSAGE, TOOL_APPROVAL_REFUSED_MESSAGE } from "@/lib/tools/approvals";
import { inEnglish, parseLocale, planText, translate, type Translate } from "@/lib/i18n/translate";
import { DEFAULT_SETTINGS } from "@/lib/ui-settings";

vi.mock("next/navigation", () => ({ usePathname: () => "/agent", useRouter: () => ({ push: vi.fn() }), useSearchParams: () => new URLSearchParams() }));

/** The files already translated. Add the files of each new batch: a text left in English fails below. */
const TRANSLATED = [
  "app/agent/page.tsx",
  "app/approvals/page.tsx",
  "app/artifacts/page.tsx",
  "app/autopilot/page.tsx",
  "app/error.tsx",
  "app/forgot-password/page.tsx",
  "app/login/page.tsx",
  "app/mcp/page.tsx",
  "app/missions/page.tsx",
  "app/not-found.tsx",
  "app/reset-password/page.tsx",
  "app/settings/page.tsx",
  "app/share/[token]/page.tsx",
  "app/skills/page.tsx",
  "app/success/page.tsx",
  "components/templates/TemplatesView.tsx",
  "app/verify-email/page.tsx",
  "app/workspace/page.tsx",
  "components/agent/AgentStatusBar.tsx",
  "components/agent/CanvasLayout.tsx",
  "components/agent/CanvasDocument.tsx",
  "components/agent/CanvasPanel.tsx",
  "components/agent/CanvasTab.tsx",
  "components/agent/ChatHeaderActions.tsx",
  "components/agent/ChatHome.tsx",
  "components/agent/GithubPublishDialog.tsx",
  "components/agent/IncompleteAnswerNotice.tsx",
  "components/agent/MarkdownTableView.tsx",
  "components/agent/NirloBee.tsx",
  "components/agent/RealMessageBubble.tsx",
  "components/agent/ShareChat.tsx",
  "components/agent/SharedMessageBody.tsx",
  "components/agent/TaskInput.tsx",
  "components/agent/ToolApprovalCard.tsx",
  "components/agent/WebSearchOfferCard.tsx",
  "components/agent/CompanyNameCard.tsx",
  "components/approvals/AgentApprovals.tsx",
  "components/approvals/ApprovalDetail.tsx",
  "components/artifacts/ArtifactPreview.tsx",
  "components/auth/AuthCard.tsx",
  "components/auth/ConfirmEmailForm.tsx",
  "components/auth/ConfirmEmailNotice.tsx",
  "components/auth/ForgotPasswordForm.tsx",
  "components/auth/LoginForm.tsx",
  "components/auth/ResetPasswordForm.tsx",
  "components/auth/SocialSignInButton.tsx",
  "components/autopilot/ApprovalCard.tsx",
  "components/autopilot/WorkflowExamples.tsx",
  "components/feedback/FeedbackDialog.tsx",
  "components/layout/AccountMenu.tsx",
  "components/layout/ComingSoonPage.tsx",
  "components/layout/DesktopSidebar.tsx",
  "components/layout/MobileTabBar.tsx",
  "components/layout/Sidebar.tsx",
  "components/settings/AgentKeys.tsx",
  "components/settings/DailyLimits.tsx",
  "components/settings/DeleteAccount.tsx",
  "components/settings/DownloadData.tsx",
  "components/settings/GithubRepoPicker.tsx",
  "components/settings/PreferencePanels.tsx",
  "components/settings/SavedMcpServers.tsx",
  "components/settings/SettingsIndex.tsx",
  "components/settings/SettingsLoadNotice.tsx",
  "components/settings/SettingsPreferences.tsx",
  "components/settings/SettingsSection.tsx",
  "components/settings/SignOutButton.tsx",
  "components/settings/UsageMeter.tsx",
  "components/templates/TemplateGallery.tsx",
  "components/ui/SettingsModal.tsx",
  "components/ui/clamped-text.tsx",
  "components/ui/dialog.tsx",
  "components/ui/sheet.tsx",
  "components/workspace/ConnectGooglePanel.tsx",
];

/** Never shown as they are: errors caught where they are thrown, a plan name (`usePlanText`), a code language. */
const NOT_SHOWN = new Set([
  "The conversation is not ready",
  "Guest import failed",
  "Failed to save title",
  "Paid access",
  "code",
  "Unknown price",
]);

/** Answers to a malformed request, which the app's own screens never send, and texts only the model reads. */
const STILL_ENGLISH = new Set([
  "Invalid request body at 0: 0",
  "No messages provided",
  "Prompt is required",
  "Invalid conversation id",
  "Invalid JSON",
  "Invalid JSON body.",
  "Invalid request body",
  "File keys and values must be strings",
  "File value for '0' must be a string.",
  "Missing 'artifactType' field.",
  "Missing 'sbxId' or 'chatId' field.",
  "Missing or empty 'files' field.",
  "Unsupported artifactType '0'. Supported: 0",
  "Another code execution is still running. Please retry when it finishes.",
  "Daily code execution limit reached (0/day).",
  "Invalid name",
  "Invalid prompt",
  "Invalid cron expression",
  "Invalid status",
  "Invalid mode",
  "Invalid approvePolicy",
  "No updates supplied",
]);

const LOOP_STOP_REASONS: LoopStopReason[] = ["empty_steps", "repeated_steps", "tool_failures"];

/** The same in every language. */
const NAMES = new Set(["Free", "Telegram", "Discord", "Slack", "Notion", "Linear", "Nirlo v1.0.0", "Google Workspace", "Autopilot", "you@example.com", "America/New_York"]);
const TEXT_ATTRIBUTES = new Set(["placeholder", "title", "aria-label", "label", "tooltip", "hint", "alt", "name", "description", "cta"]);

/** `setError(…)` keeps a text that is shown later; `toast(…)`, `toast.error(…)` and `confirm(…)` show it as it is. */
const KEEPS_TEXT = /^set\w*(Error|Message|Notice|Text|Label)$/;
const SHOWS_TEXT = /^(toast(\.\w+)?|showToast|setToast|confirm)$/;

/** The texts an expression can give, as they are written: the calls (`t(…)`) and variables are left out. */
function textsOf(node: ts.Node | undefined): string[] {
  if (!node) return [];
  if (ts.isStringLiteralLike(node)) return [node.text];
  // 0 stands for each value: "Failed (0)".
  if (ts.isTemplateExpression(node)) {
    const values = node.templateSpans.flatMap((span) => textsOf(span.expression));
    return [node.head.text + node.templateSpans.map((span) => `0${span.literal.text}`).join(""), ...values];
  }
  if (ts.isConditionalExpression(node)) return [...textsOf(node.whenTrue), ...textsOf(node.whenFalse)];
  if (ts.isBinaryExpression(node)) {
    const operator = node.operatorToken.kind;
    if (operator === ts.SyntaxKind.AmpersandAmpersandToken) return textsOf(node.right);
    const gives = [ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.PlusToken];
    return gives.includes(operator) ? [...textsOf(node.left), ...textsOf(node.right)] : [];
  }
  if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isNonNullExpression(node) || ts.isSatisfiesExpression(node)) {
    return textsOf(node.expression);
  }
  if (ts.isObjectLiteralExpression(node)) {
    return node.properties.flatMap((property) =>
      ts.isPropertyAssignment(property) && TEXT_ATTRIBUTES.has(property.name.getText()) ? textsOf(property.initializer) : [],
    );
  }
  return [];
}

/**
 * Texts shown without `t`. An error can be kept in English when `systemText` knows it, and the file
 * uses `systemText` to show it.
 */
function rawTexts(source: string): string[] {
  const file = ts.createSourceFile("x.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found: string[] = [];
  const add = (text: string) => {
    const clean = text.replace(/\s+/g, " ").trim();
    if (/[A-Za-z]{2}/.test(clean) && !NAMES.has(clean)) found.push(clean);
  };
  const addError = (text: string) => {
    if (!source.includes("systemText(") || systemText(FR, text) === text) add(text);
  };
  const visit = (node: ts.Node) => {
    if (ts.isJsxText(node)) add(node.text);
    // The `name` of a field is for the browser: it is not shown.
    const fieldName = ts.isJsxAttribute(node) && node.name.getText() === "name" && /^input$/i.test(node.parent.parent.tagName.getText());
    if (ts.isJsxAttribute(node) && !fieldName && TEXT_ATTRIBUTES.has(node.name.getText()) && node.initializer) {
      const value = ts.isJsxExpression(node.initializer) ? node.initializer.expression : node.initializer;
      textsOf(value).forEach(add);
    }
    if (ts.isJsxExpression(node) && !ts.isJsxAttribute(node.parent)) textsOf(node.expression).forEach(add);
    if (ts.isCallExpression(node)) {
      const name = node.expression.getText();
      if (SHOWS_TEXT.test(name)) node.arguments.slice(0, 1).flatMap(textsOf).forEach(add);
      if (KEEPS_TEXT.test(name)) node.arguments.flatMap(textsOf).forEach(addError);
    }
    if (ts.isNewExpression(node) && node.expression.getText() === "Error") node.arguments?.flatMap(textsOf).forEach(addError);
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

const inFrench = (node: React.ReactNode) =>
  renderToStaticMarkup(<LocaleProvider messages={FR}>{node}</LocaleProvider>).replaceAll("&#x27;", "'");

describe("French texts", () => {
  it("keep the words in braces of the English text", () => {
    const holes = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort();
    for (const [english, french] of Object.entries(FR)) {
      expect(french.trim(), english).not.toBe("");
      expect(holes(french), english).toEqual(holes(english));
    }
  });

  it.each([
    ["a text and an attribute", '<p title="Close it">Hello</p>', ["Close it", "Hello"]],
    ["a condition", '<p>{on ? "Yes" : t("No")}</p>', ["Yes"]],
    ["nested conditions", '<p>{a ? t("No") : b ? "One" : (c ? "Two" : "Three")}</p>', ["One", "Two", "Three"]],
    ["??", '<p>{error ?? "Failed"}</p>', ["Failed"]],
    ["||", '<p>{error || "Failed"}</p>', ["Failed"]],
    ["&&", '<p>{failed && "Failed"}</p>', ["Failed"]],
    ["+", '<p>{"Hello " + name}</p>', ["Hello"]],
    ["a template", "<p>{`Hello ${name}`}</p>", ["Hello 0"]],
    ["a text inside a template", '<p>{`${on ? "Yes" : t("No")} ${n}`}</p>', ["Yes"]],
    ["an attribute with a template", "<a aria-label={`Open ${name}`} />", ["Open 0"]],
    ["an attribute with a condition", '<a title={on ? "Hide" : t("Show")} />', ["Hide"]],
    ["a tooltip", '<a tooltip={copied ? "Copied!" : t("Copy")} />', ["Copied!"]],
    ["an attribute with a fallback", '<a title={name ?? "Untitled"} />', ["Untitled"]],
    ["the name of a card, not of a field", '<><Card name="Hello" /><Input name="email" /></>', ["Hello"]],
    ["a setter", 'setError("It broke")', ["It broke"]],
    ["a setter with a fallback", 'setSaveError(err instanceof Error ? err.message : "It broke")', ["It broke"]],
    ["a toast", 'toast({ title: "It broke", variant: "destructive" })', ["It broke"]],
    ["a toast method", 'toast.error("It broke")', ["It broke"]],
    ["a question", "if (!confirm(`Delete ${name}?`)) return", ["Delete 0?"]],
    ["an error", "throw new Error(data.error ?? `It broke (${status})`)", ["It broke (0)"]],
    ["nothing, for a translated text", '<p title={t("No")} className={on ? "flex gap-2" : "grid"}>{on && t("Yes")}</p>', []],
    ["a known error, in a toast", 'toast({ title: "Unauthorized" }); systemText(error)', ["Unauthorized"]],
    ["a known error, in a file that does not translate errors", 'setError("Unauthorized")', ["Unauthorized"]],
    ["nothing, for an error translated when shown", "setError(`Failed to load repos (${status})`); systemText(error)", []],
  ])("left in English are found: %s", (_form, source, expected) => {
    expect(rawTexts(source)).toEqual(expected);
  });

  it("are used by every translated file", () => {
    for (const file of TRANSLATED) {
      const raw = rawTexts(readFileSync(path.resolve(__dirname, "../src", file), "utf8"));
      expect(raw.filter((text) => !NOT_SHOWN.has(text)), file).toEqual([]);
    }
  });
});

describe("translate", () => {
  it("fills in the values, and leaves English as it is written", () => {
    expect(translate(FR, "{n} a day", { n: 20 })).toBe("20 par jour");
    expect(translate(null, "{n} a day", { n: 20 })).toBe("20 a day");
    expect(translate(null, "{n} a day", {})).toBe("{n} a day");
    expect(translate(FR, "toString")).toBe("toString");
  });

  it("knows the plan names sent by the server", () => {
    expect(planText(FR, "Trial (3d left)")).toBe("Essai (encore 3 j)");
    expect(planText(null, "Trial (3d left)")).toBe("Trial (3d left)");
    expect(planText(FR, "Another plan")).toBe("Another plan");
  });

  it("falls back to English for an unknown language", () => {
    expect([parseLocale("fr"), parseLocale("en"), parseLocale("xx"), parseLocale(undefined)]).toEqual(["fr", "en", "en", "en"]);
  });
});

describe("the interface in French", () => {
  it("translates the menu and keeps its links", () => {
    const html = inFrench(<MobileTabBar />);
    for (const label of ["Chat", "Agents", "Approbations", "Réglages"]) expect(html).toContain(label);
    for (const { href } of MOBILE_TABS) expect(html).toContain(`href="${href}"`);
  });

  it("translates the settings, labels passed as data included", () => {
    const panel = { settings: DEFAULT_SETTINGS, update: () => {} };
    const html = inFrench(
      <>
        <GeneralPanel {...panel} />
        <AppearancePanel {...panel} />
        <PrivacyPanel />
        <DailyLimits limits={{ fast: 20, thinking: 5, advanced: 5 }} canUsePaidModes={false} />
        <DeleteAccount initiallyOpen />
      </>,
    );
    for (const text of ["Langue des réponses", "Clair", "Sombre", "Mixte", "20 par jour", "Réflexion", "Tapez DELETE pour confirmer"]) {
      expect(html).toContain(text);
    }
    expect(html).not.toMatch(/>(Theme|Light|Dark|Workspace|Hybrid|Fast|Think)</);
  });
});

describe("the errors of the GitHub repos", () => {
  const repo = { id: 1, fullName: "acme/site", private: false, defaultBranch: "main", selected: true };
  const view = (state: "ready" | "error", text: string) => (
    <GithubRepoView
      state={state}
      configured
      connected
      repos={state === "ready" ? [repo] : []}
      error={{ text, fallback: state === "ready" ? "Failed to pull repo into Canvas" : "Failed to load GitHub repos" }}
      pendingId={null}
      pullingId={null}
      onToggle={() => {}}
      onPull={() => {}}
    />
  );

  it("are translated, and a text not known gives the general one", () => {
    expect(inFrench(view("error", "GitHub not connected"))).toContain("GitHub n’est pas connecté.");
    expect(inFrench(view("error", "Failed to load repos (502)"))).toContain("Le chargement des dépôts a échoué (502)");
    for (const text of ["Failed to fetch", "github_repo_list_failed_502"]) {
      const html = inFrench(view("error", text));
      expect(html).toContain("Le chargement des dépôts GitHub a échoué.");
      expect(html).not.toContain(text);
    }
  });

  it("are shown above the list when an action fails", () => {
    const html = inFrench(view("ready", "Failed to save selection"));
    expect(html).toContain("Le choix du dépôt n’a pas pu être enregistré");
    expect(html).toContain("acme/site");
  });

  it("are shown before the invitation to connect, when the connection could not be read", () => {
    const html = renderToStaticMarkup(
      <GithubRepoView
        state="error"
        configured={null}
        connected={false}
        repos={[]}
        error={{ text: "Failed to fetch", fallback: "Failed to load GitHub repos" }}
        pendingId={null}
        pullingId={null}
        onToggle={() => {}}
        onPull={() => {}}
      />,
    );
    expect(html).toContain("Failed to load GitHub repos");
    expect(html).not.toContain("Connect GitHub");
  });

  it("are the same in English, with the general one for a text not known", () => {
    expect(renderToStaticMarkup(view("error", "GitHub not connected"))).toContain(">GitHub not connected<");
    expect(renderToStaticMarkup(view("ready", "github_branch_lookup_failed_404"))).toContain(">Failed to pull repo into Canvas<");
    expect(renderToStaticMarkup(view("ready", "Failed to pull repo (500)"))).toContain(">Failed to pull repo (500)<");
  });
});

describe("texts that arrive as data", () => {
  const answer = (text: string) =>
    inFrench(<RealMessageBubble message={{ id: "m1", role: "assistant", parts: [{ type: "text", text }] }} />);

  it("translates every notice and fallback of the chat", () => {
    const texts = [
      ...Object.values(CHAT_INCOMPLETE_TEXT),
      ...Object.values(BUILDER_INCOMPLETE_TEXT),
      ASSISTANT_PENDING_TEXT,
      NON_RENDERABLE_ASSISTANT_FALLBACK_TEXT,
      conversationLoadErrorText(404),
      conversationLoadErrorText(500),
      getErrorResponse("internal_error", "r1").error,
      TOOL_APPROVAL_ALREADY_ANSWERED_MESSAGE,
      TOOL_APPROVAL_REFUSED_MESSAGE,
      ...LOOP_STOP_REASONS.map(buildLoopGuardMessage),
    ];
    for (const text of texts) expect(systemText(FR, text), text).not.toBe(text);
  });

  it("translates what the Canvas says of a Next.js project", () => {
    const found = (files: Record<string, string>) => {
      const { errors, warnings } = analyzeBundleReadiness("nextjs-bundle", files);
      return [...errors, ...warnings];
    };
    const texts = [...found({}), ...found({ "package.json": "{}" }), ...found({ "package.json": "{" })];
    expect(new Set(texts).size).toBe(10);
    for (const text of texts) expect(systemText(FR, text), text).not.toBe(text);
    expect(systemText(FR, 'app/layout.tsx: "./globals.css" is missing.')).toBe("app/layout.tsx\u00a0: le fichier «\u00a0./globals.css\u00a0» manque.");
  });

  it.each([
    "app/api/chat/route.ts",
    "app/api/generate-image/route.ts",
    "app/api/preview/route.ts",
    "app/api/sandbox/preview/route.ts",
    "lib/chat/access-gates.ts",
    "lib/execution/limits.ts",
    "app/api/autopilot/workflows/route.ts",
    "app/api/autopilot/workflows/[workflowId]/route.ts",
    "app/api/autopilot/workflows/[workflowId]/run/route.ts",
  ])("translates the errors written in %s", (file) => {
    const source = readFileSync(path.resolve(__dirname, "../src", file), "utf8");
    const texts = [...source.matchAll(/(?:error|message|Message|STREAM_ERROR_TEXT)(?::| =)\s*(["`])([A-Z].*?)\1/g)]
      .map((match) => match[2].replace(/\$\{[^}]*\}/g, "0"))
      .filter((text) => !STILL_ENGLISH.has(text));
    expect(texts.length).toBeGreaterThan(0);
    for (const text of texts) expect(systemText(FR, text), text).not.toBe(text);
  });

  it("translates the notice at the end of a saved answer, not the answer", () => {
    for (const reason of LOOP_STOP_REASONS) {
      const html = answer(withLoopGuardNotice("Settings\n\nDone", reason));
      expect(html).toContain("Settings\n\nDone\n\nJ’ai arrêté ici");
      expect(html).not.toContain("I stopped here");
    }
    expect(answerText(null, withLoopGuardNotice("Done", "empty_steps"))).toBe(withLoopGuardNotice("Done", "empty_steps"));
  });

  it("translates the notices of an answer on the public page of a shared chat, and nothing the user wrote", () => {
    const shared = (role: "user" | "assistant", text: string) =>
      inFrench(<SharedMessageBody message={{ role, kind: "text", text }} />);
    const { content } = withNoticePart(withLoopGuardNotice("Settings", "tool_failures"), CHAT_INCOMPLETE_TEXT["step-limit"]);
    const html = shared("assistant", content);
    expect(html).toContain("Settings\n\nJ’ai arrêté ici");
    expect(html).toContain("\n\nCette réponse est incomplète");
    expect(html).not.toMatch(/I stopped here|This answer is incomplete/);
    for (const text of Object.values(BUILDER_INCOMPLETE_TEXT)) expect(shared("assistant", text)).toContain("Rien n’a été créé");
    expect(shared("user", content)).toContain("I stopped here");
  });

  it("keeps the numbers, and translates an error inside another", () => {
    expect(systemText(FR, "Daily web search limit reached (20/day).")).toBe("Limite de recherches web atteinte (20 par jour).");
    expect(systemText(FR, "I hit an error while responding: Too many requests. Please retry shortly.")).toBe(
      "Une erreur est survenue pendant la réponse\u00a0: Trop de demandes. Réessayez dans un instant.",
    );
    expect(systemText(FR, "Publish failed (500)", "Failed to publish")).toBe("La publication a échoué (500)");
    expect(systemText(FR, "github_ref_update_failed_422", "Failed to publish")).toBe("La publication a échoué");
    expect(systemText(FR, "Provider said no")).toBe("Provider said no");
    expect(systemText(null, "Something went wrong.")).toBe("Something went wrong.");
  });

  it("never changes an answer of the model, even one that is a word of the interface", () => {
    expect(answer("Done")).toContain(">Done<");
    expect(answer("Settings")).toContain(">Settings<");
  });

  it("shows the notice of a cut answer in French, with its buttons", () => {
    const html = inFrench(
      <RealMessageBubble
        message={{ id: "m1", role: "assistant", parts: [{ type: "text", text: "A" }, { type: "text", text: CHAT_INCOMPLETE_TEXT.length }] }}
        onContinue={() => {}}
        onRegenerate={() => {}}
      />,
    );
    for (const text of ["Cette réponse est incomplète", ">Continuer<", ">Réessayer<"]) expect(html).toContain(text);
  });
});

const inFR: Translate = (message, values) => translate(FR, message, values);

describe("Autopilot in French", () => {
  const workflow = {
    id: "w1",
    name: "Digest",
    prompt: "Write",
    cronExpression: "0 9 * * 1,5",
    timezone: "Europe/Brussels",
    status: "active" as const,
    mode: "observe" as const,
    lastRunStatus: null,
    nextRunAt: "2026-12-25T09:00:00.000Z",
  };

  it.each([
    ["0 */3 * * *", "Toutes les 3 heures, à l’heure pile"],
    ["0 * * * *", "Chaque heure, à l’heure pile"],
    ["5 * * * *", "Chaque heure, à 05 min"],
    ["0 8 * * *", "Chaque jour à 08:00"],
    ["30 7 * * 1-5", "Du lundi au vendredi à 07:30"],
    ["0 9 * * 0", "Chaque dimanche à 09:00"],
    ["0 9 * * 1,3,5", "Chaque lundi, mercredi et vendredi à 09:00"],
    ["0 0 1 * *", "Le 1er de chaque mois à 00:00"],
    ["0 0 21 * *", "Le 21 de chaque mois à 00:00"],
    ["0 0 2 * *", "Le 2 de chaque mois à 00:00"],
  ])("reads the schedule %s", (cron, text) => {
    expect(describeCron(cron, inFR)).toBe(text);
  });

  it("understands its own French example of a request", () => {
    const result = parseWorkflowRequest(inFR("Every Monday, draft a weekly update for our clients in 200 words"));
    expect(result).toMatchObject({ ok: true, draft: { cronExpression: "0 9 * * 1" } });
  });

  it("translates the questions, and the messages at the end of a run", () => {
    expect(approvalQuestion("dry-run", "Digest", inFR)).toBe(
      "Activer «\u00a0Digest\u00a0»\u00a0? Sa prochaine exécution agira pour de vrai.",
    );
    const runs = [
      { status: "success", mode: "active" },
      { status: "success", mode: "observe" },
      { status: "refused" },
      { status: "failed" },
    ] as const;
    for (const run of runs) {
      for (const saved of [true, false]) {
        const { message } = runNowToast("Digest", run, saved, inFR);
        expect(message).toContain("«\u00a0Digest\u00a0»");
        expect(message).not.toBe(runNowToast("Digest", run, saved).message);
      }
    }
    expect(inFR(RUNNING_TEXT)).not.toBe(RUNNING_TEXT);
    // The two states whose English word already had another translation.
    expect([inFR("active|workflow"), inFR("active"), inEnglish("active|workflow")]).toEqual(["actif", "active", "active"]);
  });

  it("translates the approvals, their schedule and their past runs", () => {
    const run = { id: "r1", workflowId: "w1", startedAt: "2026-12-21T00:00:00.000Z", errorMessage: null };
    const card = inFrench(<ApprovalCard workflow={workflow} kind="dry-run" busyId={null} onApprove={() => {}} />);
    const detail = inFrench(
      <ApprovalDetail
        workflow={workflow}
        kind="policy"
        text="The tools Autopilot may use changed. Nothing runs until you approve."
        action="Approve"
        runs={[{ ...run, status: "failed", summary: "The model returned an empty response." }]}
        saving={false}
        disabled={false}
        onApprove={() => {}}
      />,
    );
    for (const text of ["Chaque lundi et vendredi à 09:00", "Essai à blanc seulement", ">Vérifier<", ">Activer<", 'aria-label="Activer «\u00a0Digest\u00a0»"']) expect(card).toContain(text);
    for (const text of ["En attente de votre accord", ">Consigne<", ">Échoué<", "Le modèle a renvoyé une réponse vide."]) expect(detail).toContain(text);
    expect(detail).toContain("déc.");
  });

  it("translates the examples", () => {
    const html = inFrench(<WorkflowExamples onPick={() => {}} />);
    for (const text of ["Partir d’un exemple", "Point client", "Bilan du mois"]) expect(html).toContain(text);
  });

  it("translates every notice of a run, first or last, and not the text of the run", async () => {
    const reasons: IncompleteReason[] = ["length", "content-filter", "error", "step-limit"];
    for (const reason of reasons) {
      for (const saved of [true, false]) {
        const notice = autopilotIncompleteText(reason, saved);
        const french = systemText(FR, notice);
        expect(french).toMatch(/^Cette exécution est incomplète/);
        expect(runText(FR, notice)).toBe(french);
        expect(runText(FR, `${notice}\n\nDone\n\nSettings`)).toBe(`${french}\n\nDone\n\nSettings`);
        expect(answerText(FR, `Done\n\n${notice}`)).toBe(`Done\n\n${french}`);
      }
    }
    expect(runText(FR, withLoopGuardNotice("Done", "empty_steps"))).toMatch(/^Done\n\nJ’ai arrêté ici/);
    expect(runText(FR, "Done")).toBe("Done");
    const refusal = await refuseIfPolicyChanged({ mode: "active", policyHash: "old" } as never);
    expect(runText(FR, refusal!.summary)).toMatch(/^Refusé/);
    for (const text of [RUN_IN_PROGRESS_MESSAGE, RUN_NOT_RECORDED_MESSAGE]) expect(systemText(FR, text)).not.toBe(text);
    expect(systemText(FR, "Usage limit reached: Monthly usage limit reached. It resets on the 1st of next month (UTC).")).toBe(
      "Limite d’utilisation atteinte\u00a0: Limite du mois atteinte. Elle repart à zéro le 1er du mois prochain (UTC).",
    );
  });
});

describe("the other pages in French", () => {
  it("translates the workspace before Google is connected", () => {
    const panel = (reconnect?: "old-access" | "drive-missing") =>
      inFrench(<ConnectGooglePanel reconnect={reconnect} disconnecting={false} onDisconnect={() => {}} />);
    expect(panel()).toContain(">Connecter Google Workspace<");
    expect(panel("old-access")).toContain("Nirlo ne demande plus à lire tout votre Drive.");
    expect(panel("drive-missing")).toContain("Nirlo n’a pas reçu l’accès aux fichiers Drive");
  });

  it("translates the preview of a past creation, its date included", () => {
    const version = { id: "v1", title: "Bakery", artifactType: "react-app" as const, chatId: "c1", createdAt: "2026-12-22T10:00:00Z", payload: {} };
    const html = inFrench(<ArtifactPreview version={version} onClose={() => {}} />);
    for (const text of ["App React · 22 déc. 2026", "Ouvrir le chat", 'aria-label="Fermer l’aperçu"']) expect(html).toContain(text);
  });

  it("translates the sign-in page and the errors of a wrong password or a known e-mail", () => {
    const html = inFrench(<LoginPage />);
    for (const text of ["Bienvenue sur Nirlo", "Continuer avec Google", "Afficher le mot de passe", ">Mot de passe<"]) expect(html).toContain(text);
    expect(html).not.toContain("GitHub");
    vi.stubEnv("GITHUB_LOGIN_CLIENT_ID", "id");
    expect(inFrench(<LoginPage />)).not.toContain("GitHub");
    vi.stubEnv("GITHUB_LOGIN_CLIENT_SECRET", "secret");
    expect(inFrench(<LoginPage />)).toContain("Continuer avec GitHub");
    vi.unstubAllEnvs();
    const codes = [
      BASE_ERROR_CODES.INVALID_EMAIL_OR_PASSWORD,
      BASE_ERROR_CODES.INVALID_EMAIL,
      BASE_ERROR_CODES.USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL,
      BASE_ERROR_CODES.PASSWORD_TOO_SHORT,
      BASE_ERROR_CODES.PASSWORD_TOO_LONG,
    ];
    for (const { message } of codes) expect(systemText(FR, message), message).not.toBe(message);
    // Sent by better-auth's rate limiter.
    expect(systemText(FR, "Too many requests. Please try again later.")).toBe("Trop de demandes. Réessayez plus tard.");
  });

  it("translates the mission inbox and the error page", () => {
    expect(inFrench(<MissionsPage />)).toContain("Agents Nirlo (spécialistes et personnalisés)");
    const html = inFrench(<GlobalError error={Object.assign(new Error("x"), { digest: "42" })} reset={() => {}} />);
    for (const text of ["Un problème est survenu", "Numéro de l’erreur\u00a0: 42", "Réessayer"]) expect(html).toContain(text);
  });

  it("translates the marks of what is not shared, inside a message", () => {
    const text = `Look: ${FILE_NOT_SHARED_TEXT} ${imageNotSharedText("")} ${imageNotSharedText("a $& cat")}`;
    const shared = (messages: typeof FR | null) =>
      renderToStaticMarkup(
        <LocaleProvider messages={messages}>
          <SharedMessageBody message={{ role: "user", kind: "text", text }} />
        </LocaleProvider>,
      ).replaceAll("&amp;", "&");
    expect(shared(FR)).toContain("Look: [Fichier non partagé] [Image non partagée] [Image non partagée\u00a0: a $& cat]");
    expect(shared(null)).toContain(text);
    for (const length of [300, 500]) expect(sharedMediaText(FR, imageNotSharedText("a".repeat(length)))).toBe(`[Image non partagée\u00a0: ${"a".repeat(300)}]`);
  });
});

describe("repeated marks and notices", () => {
  const units = ["[Image not shared: ", "Usage limit reached: ", "I hit an error while responding: ", "\n\nNothing was built: x", "This run is incomplete: x\n\n"];
  it.each(units)("keep the end of the text (%j)", { timeout: 2000 }, (unit) => {
    const text = `${unit.repeat(400_000 / unit.length)}x`;
    for (const show of [systemText, answerText, runText, sharedMediaText]) expect(show(FR, text)).toMatch(/x$/);
  });
});
