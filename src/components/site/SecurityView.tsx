import Link from "next/link";
import type { ReactNode } from "react";
import { FooterLinks } from "@/components/site/FooterLinks";
import { MobileFooter } from "@/components/site/MobileFooter";
import { SiteLanguage } from "@/components/site/SiteLanguage";
import { NirloWordmark } from "@/components/ui/QuillLogo";
import { siteTranslator, type SiteMessage } from "@/lib/i18n/site";
import { sitePath } from "@/lib/i18n/site-path";
import type { Locale } from "@/lib/i18n/translate";

type PointText = readonly [label: SiteMessage, text: SiteMessage];

/** Each line says what the code does today: change it with the code. */
const SEES: readonly PointText[] = [
  ["In the chat", "your messages, the answers and the files you attach. If you are signed in, they are saved in your account."],
  ["With Claude Code, if you connect it", "the name of each tool it uses, whether it worked, how long it took, the first line of commands, the path of changed files and the address of web pages."],
  ["Before a sensitive command of Claude Code", "the lines concerned and the folder, so that you can decide."],
  ["When you sign in", "the IP address and browser of each session. The IP address is also in the technical logs, for security and troubleshooting."],
];

const BLOCKS: readonly PointText[] = [
  ["Sensitive commands of Claude Code (Pro)", "sending code, deleting files or data, putting something online. Nirlo asks for your approval before the ones it recognises. Without an answer within 5 minutes, the command is refused."],
  ["A stopped agent", "after “Stop”, the next action of Claude Code that Nirlo checks is refused."],
  ["Autopilot", "a new workflow starts as a dry run. Until you approve it, its result stays in the run history and saves no chat. It cannot use any tool."],
  ["Code that Nirlo runs in the chat", "it runs in an isolated space, without internet access."],
  ["The preview of generated pages", "it is separate from your account and cannot read your session."],
  ["Repeated password attempts", "they are limited."],
];

const DOES_NOT_BLOCK: readonly PointText[] = [
  ["Every command", "Nirlo recognises the most common ones. A script can hide one."],
  ["Files that Claude Code changes itself, and MCP tools", "they are logged, but do not wait for your approval."],
  ["A command that already runs", "“Stop” does not cut it."],
  ["An outage", "if Nirlo does not answer when it is asked to check an action, Claude Code goes on with its own rules. With strict mode, an option of the plugin, the risky commands Nirlo recognises are refused instead."],
  ["Every secret", "Nirlo masks the ones it recognises in the log, not all of them. Do not put a password in a command or a message."],
  ["Mistakes of the AI", "an answer can be wrong, and a web page or a document can contain misleading instructions. Check before you act."],
  ["The live preview of a Next.js project", "it runs in an isolated space, but with internet access."],
];

const KEEPS: readonly PointText[] = [
  ["Conversations, images and attached files", "until you delete them, or delete your account."],
  ["Agent activity and approval requests", "90 days."],
  ["After you delete your account", "usage figures (model, amount, cost) are kept, without a link to you. If the account had the free Pro trial, a coded fingerprint of its email address is kept for 12 months. Stripe keeps payment records as the law requires."],
  ["Backups and technical logs", "they expire on the schedule of each provider."],
];

const PROVIDERS: readonly (readonly [name: SiteMessage, role: SiteMessage, when: SiteMessage])[] = [
  ["Vercel", "Hosts the site, counts page views", "Always"],
  ["Neon", "Hosts the database", "Always"],
  ["Google (Gemini), OpenRouter or Vercel AI Gateway", "Run the AI models", "Depending on the model used for your message"],
  ["Tavily", "Searches the web", "When web search is used"],
  ["OpenAI", "Prepares your documents for search", "If you use the knowledge base"],
  ["E2B", "Runs code and live previews", "When Nirlo runs code or a preview"],
  ["unpkg, esm.sh, Google Fonts", "Serve files to page previews", "When a preview needs them"],
  ["Resend", "Sends account emails, such as a password reset", "When Nirlo sends you an email, or you write to us from the app"],
  ["Stripe", "Handles payments", "If you subscribe"],
  ["Google, GitHub", "Sign-in, and access to your documents or repositories", "If you use them"],
  ["Cloudflare, Google (Gmail)", "Receive and keep the emails you send us", "If you write to us"],
];

/** A text whose e-mail addresses are links. */
function Text({ children }: { children: string }) {
  return children.split(/([a-z]+@nirlo\.app)/).map((part, index) =>
    index % 2 === 0 ? (
      part
    ) : (
      <a key={index} href={`mailto:${part}`} className="text-quill-accent hover:underline">
        {part}
      </a>
    ),
  );
}

/** « Label: text », with the space French puts before the colon. */
function Point({ locale, point: [label, text] }: { locale: Locale; point: PointText }) {
  const t = siteTranslator(locale);
  return (
    <>
      <strong className="font-medium text-quill-text">{t(label)}</strong>
      {locale === "fr" ? "\u00a0: " : ": "}
      <Text>{t(text)}</Text>
    </>
  );
}

function Points({ locale, points }: { locale: Locale; points: readonly PointText[] }) {
  return (
    <ul className="space-y-3">
      {points.map((point) => (
        <li key={point[0]}>
          <Point locale={locale} point={point} />
        </li>
      ))}
    </ul>
  );
}

function Part({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h2 className="mb-3 text-lg font-semibold">{title}</h2>
      <div className="space-y-4 text-sm leading-relaxed text-quill-muted">{children}</div>
    </section>
  );
}

export function SecurityView({ locale }: { locale: Locale }) {
  const t = siteTranslator(locale);
  return (
    <div lang={locale} className="min-h-screen bg-quill-bg text-quill-text">
      <SiteLanguage locale={locale} />
      <nav className="mx-auto flex h-14 max-w-4xl items-center border-b border-quill-border px-4 sm:px-6">
        <Link href={sitePath(locale, "/")} aria-label="Nirlo">
          <NirloWordmark height={24} />
        </Link>
      </nav>

      <main className="mx-auto max-w-3xl px-4 py-12 sm:px-6 sm:py-16">
        <h1 className="mb-3 font-[family-name:var(--font-sora)] text-3xl font-semibold tracking-[-0.03em] sm:text-4xl">
          {t("Security")}
        </h1>
        <p className="mb-10 text-base text-quill-muted">{t("What Nirlo sees, what it blocks, and what it does not block.")}</p>

        <div className="space-y-10">
          <Part title={t("What Nirlo sees")}>
            <Points locale={locale} points={SEES} />
            <p><Text>{t("Nirlo does not receive your project files or your conversation with Claude Code. The first line of a command can still contain part of them.")}</Text></p>
            <p><Text>{t("Nirlo is not end-to-end encrypted: the team that runs the service can technically access the database.")}</Text></p>
          </Part>

          <Part title={t("What Nirlo blocks")}>
            <Points locale={locale} points={BLOCKS} />
          </Part>

          <Part title={t("What Nirlo does not block")}>
            <Points locale={locale} points={DOES_NOT_BLOCK} />
            <p><Text>{t("Nirlo does not offer two-factor authentication yet. You can sign in with Google or GitHub and turn it on there.")}</Text></p>
          </Part>

          <Part title={t("How your access is protected")}>
            <ul className="list-disc space-y-2 pl-5">
              <li><Text>{t("Traffic with the site is encrypted (HTTPS). The database is encrypted at rest by Neon, our database host.")}</Text></li>
              <li><Text>{t("We do not keep your password in clear text, only a hash of it.")}</Text></li>
              <li><Text>{t("An agent key is shown only once. We keep only a hash of it. A key you revoke stops working right away.")}</Text></li>
              <li><Text>{t("Card numbers are handled by Stripe. Nirlo does not receive them.")}</Text></li>
            </ul>
          </Part>

          <Part title={t("Service providers")}>
            <ul className="divide-y divide-quill-border border-y border-quill-border">
              {PROVIDERS.map(([name, role, when]) => (
                <li key={name} className="grid gap-x-6 py-3 sm:grid-cols-3">
                  <strong className="font-medium text-quill-text">{t(name)}</strong>
                  <span>{t(role)}</span>
                  <span>{t(when)}</span>
                </li>
              ))}
            </ul>
            <p><Point locale={locale} point={["Where", "the server code of Nirlo runs in Frankfurt, Germany. Some providers also process data outside the European Union, including in the United States."]} /></p>
            <p><Point locale={locale} point={["Data processing agreement (DPA)", "Nirlo does not offer one to sign yet. If your company needs one, write to support@nirlo.app."]} /></p>
          </Part>

          <Part title={t("How long")}>
            <Points locale={locale} points={KEEPS} />
            <p>
              <Link href="/privacy" className="text-quill-accent hover:underline">
                {t("The details are in the Privacy Policy.")}
              </Link>
            </p>
          </Part>

          <Part title={t("Report a problem")}>
            <p><Text>{t("Found a vulnerability? Write to security@nirlo.app, with the steps to reproduce it. Please do not make it public before it is fixed, and do not touch other people's data.")}</Text></p>
          </Part>
        </div>

        <footer className="mt-16 flex justify-center border-t border-quill-border pt-8">
          <MobileFooter locale={locale} page="/security" />
          <FooterLinks locale={locale} page="/security" />
        </footer>
      </main>
    </div>
  );
}
