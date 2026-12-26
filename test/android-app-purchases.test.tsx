import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { NextRequest } from "next/server";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import GuidePage from "@/app/docs/[slug]/page";
import { AndroidAppProvider } from "@/components/AndroidApp";
import { ProNote } from "@/components/approvals/AgentApprovals";
import { LocaleProvider, useAnswerText, useRunText, useSystemText } from "@/components/LocaleProvider";
import { DeletionProblemNotice } from "@/components/settings/DeleteAccount";
import { AboutView } from "@/components/site/AboutView";
import { HomeView } from "@/components/site/HomeView";
import { ACCOUNT_DELETION_CODES, deletionProblem } from "@/lib/account/deletion-messages";
import { budgetRefusalMessage } from "@/lib/chat/cost-budgets";
import { FR } from "@/lib/i18n/fr";
import { isAndroidApp, withoutUpgrade } from "@/lib/mobile-app";
import { proxy } from "@/proxy";

vi.mock("next/navigation", () => ({ notFound: vi.fn(), useRouter: () => ({ push: vi.fn() }) }));

const APP = "Mozilla/5.0 (Linux; Android 16; wv) Chrome/140.0 Mobile Safari/537.36 QuillAndroid/1.0";
const PHONE_BROWSER = "Mozilla/5.0 (Linux; Android 16) Chrome/140.0 Mobile Safari/537.36";

const PURCHASE_LINK = /href="[^"]*(\/pricing|\/api\/stripe\/)/;
const render = (node: React.ReactNode, inApp: boolean, messages: typeof FR | null = null) =>
  renderToStaticMarkup(
    <AndroidAppProvider value={inApp}>
      <LocaleProvider messages={messages}>{node}</LocaleProvider>
    </AndroidAppProvider>,
  );
const open = (path: string, userAgent: string) =>
  proxy(new NextRequest(`https://nirlo.app${path}`, { headers: { "user-agent": userAgent } }));

describe("no purchase in the Android app (Google Play)", () => {
  it("tells the app from the browser of the same phone", () => {
    expect(isAndroidApp(APP)).toBe(true);
    expect(isAndroidApp(PHONE_BROWSER)).toBe(false);
    expect(isAndroidApp(null)).toBe(false);
  });

  it.each(["/pricing", "/fr/pricing"])("sends the app from %s to the chat, and nobody else", (path) => {
    expect(open(path, APP).headers.get("location")).toBe("https://nirlo.app/agent");
    expect(open(path, PHONE_BROWSER).headers.get("location")).toBeNull();
    expect(open("/settings", APP).headers.get("location")).toBeNull();
  });

  it.each([
    ["home", <HomeView key="home" locale="en" />],
    ["French home", <HomeView key="accueil" locale="fr" />],
    ["about", <AboutView key="about" locale="en" />],
    ["approvals", <ProNote key="approvals" />],
    [
      "account deletion",
      <DeletionProblemNotice key="deletion" problem={deletionProblem(ACCOUNT_DELETION_CODES.subscriptionActive)} />,
    ],
  ])("has no link to a purchase in: %s", (_name, node) => {
    expect(render(node, true)).not.toMatch(PURCHASE_LINK);
    expect(render(node, false)).toMatch(PURCHASE_LINK);
  });

  it("hides the link to the prices in the guides", async () => {
    const page = await GuidePage({ params: Promise.resolve({ slug: "plans-and-limits" }) });
    expect(render(page, true)).not.toMatch(PURCHASE_LINK);
    expect(render(page, false)).toMatch(PURCHASE_LINK);
  });

  it("says where to manage a subscription instead", () => {
    const notice = <DeletionProblemNotice problem={deletionProblem(ACCOUNT_DELETION_CODES.subscriptionActive)} />;
    expect(render(notice, true)).toContain("Manage your subscription on the Nirlo website.");
    expect(render(notice, true, FR)).toContain("Gérez votre abonnement sur le site de Nirlo.");
  });

  it("does not ask to upgrade when a limit is reached", () => {
    const Shown = ({ text }: { text: string }) => (
      <>
        {useSystemText()(text)} {useAnswerText()(text)} {useRunText()(text)}
      </>
    );
    for (const text of [
      budgetRefusalMessage("free"),
      `I hit an error while responding: ${budgetRefusalMessage("free")}`,
      "Daily token limit reached (50,000 / 50,000). Upgrade to Pro for higher limits.",
      "Think and Pro are paid modes. Upgrade your account to use them.",
    ]) {
      expect(render(<Shown text={text} />, false)).toContain("Upgrade");
      expect(render(<Shown text={text} />, true)).not.toMatch(/Upgrade/);
      expect(render(<Shown text={text} />, true, FR)).not.toMatch(/Upgrade|limit reached|paid modes|Passez/);
    }
    expect(render(<AboutView locale="en" />, true)).not.toContain("Upgrade");
  });

  it("leaves an answer of the model as it is", () => {
    const answer = "Your notes say: Think and Pro are paid modes. Upgrade your account to use them.";
    expect(withoutUpgrade(answer)).toBe(answer);
  });

  it("knows every file that links to a purchase", () => {
    const src = join(__dirname, "..", "src");
    const files = readdirSync(src, { recursive: true, encoding: "utf8" })
      .map((file) => file.replaceAll("\\", "/"))
      .filter((file) => file.endsWith(".tsx"));
    for (const file of files) {
      const code = readFileSync(join(src, file), "utf8");
      if (!/"\/pricing"|\/api\/stripe\//.test(code)) continue;
      // The price pages and their button: the app never opens them.
      if (/^(app\/(fr\/)?pricing\/|components\/(site\/PricingView|pricing\/))/.test(file)) continue;
      expect(code, file).toMatch(/WebsiteOnly|useAndroidApp/);
    }
  });
});
