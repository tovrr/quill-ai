import Link from "next/link";
import { WebsiteOnly } from "@/components/AndroidApp";
import type { ReactNode } from "react";
import {
  ArrowDownIcon,
  ArrowRightIcon,
  ChartBarIcon,
  ClipboardDocumentListIcon,
  ClockIcon,
  CodeBracketIcon,
  MagnifyingGlassIcon,
  PencilSquareIcon,
  PhotoIcon,
  PlayIcon,
  ShieldCheckIcon,
} from "@heroicons/react/24/outline";
import { NirloWordmark } from "@/components/ui/QuillLogo";
import { ThemeToggle } from "@/components/ThemeToggle";
import { Copyright } from "@/components/site/Copyright";
import { FooterLinks } from "@/components/site/FooterLinks";
import { MobileFooter } from "@/components/site/MobileFooter";
import { SiteLanguage } from "@/components/site/SiteLanguage";
import { siteTranslator, type SiteMessage } from "@/lib/i18n/site";
import { sitePath } from "@/lib/i18n/site-path";
import type { Locale } from "@/lib/i18n/translate";

const controls: { icon: ReactNode; title: SiteMessage; description: SiteMessage }[] = [
  {
    icon: <ClipboardDocumentListIcon className="h-5.5 w-5.5" aria-hidden="true" />,
    title: "One activity log",
    description: "The commands, file changes and web pages of Claude Code, and the tools used in your chats: what ran, when, and whether it worked.",
  },
  {
    icon: <ShieldCheckIcon className="h-5.5 w-5.5" aria-hidden="true" />,
    title: "Approve or stop, with Pro",
    description: "Claude Code waits for your answer before a risky command Nirlo recognises. Without one in 5 minutes, it is denied. You can also stop it before its next action.",
  },
  {
    icon: <ClockIcon className="h-5.5 w-5.5" aria-hidden="true" />,
    title: "Recurring tasks",
    description: "A new Autopilot workflow starts as a dry run. It stays one until you turn it on, and you can pause it at any time.",
  },
];

const capabilities: { icon: ReactNode; title: SiteMessage; description: SiteMessage; color: string }[] = [
  {
    icon: <MagnifyingGlassIcon className="h-5.5 w-5.5" aria-hidden="true" />,
    title: "Deep Research",
    description: "Web research with numbered, cited sources you can open.",
    color: "#F87171",
  },
  {
    icon: <CodeBracketIcon className="h-5.5 w-5.5" aria-hidden="true" />,
    title: "App Builder",
    description: "Generate pages, React apps and Next.js bundles with a live preview. Generated code is checked, and fixed once when it has errors.",
    color: "#F87171",
  },
  {
    icon: <PencilSquareIcon className="h-5.5 w-5.5" aria-hidden="true" />,
    title: "Write & Create",
    description: "Draft emails, posts and documents, with your own style instructions applied to every chat.",
    color: "#34d399",
  },
  {
    icon: <ChartBarIcon className="h-5.5 w-5.5" aria-hidden="true" />,
    title: "Analyze Data",
    description: "Attach a file and ask questions about it, in the same chat.",
    color: "#fbbf24",
  },
  {
    icon: <PhotoIcon className="h-5.5 w-5.5" aria-hidden="true" />,
    title: "Generate Images",
    description: "Generate images from a description, in the same chat.",
    color: "#f87171",
  },
];

const exampleTasks: SiteMessage[] = [
  "Research all Series A AI startups from Q1 2026 and create a competitive landscape report",
  "Build me a full React landing page with Tailwind, animations, and a waitlist form",
  "Create a React dashboard app with auth UI and preview it live in canvas",
  "Analyze my Q4 sales CSV and identify the top 3 revenue growth opportunities",
  "Write 5 cold email variants for my B2B SaaS product targeting CTOs",
  "Find the top 20 newsletters in the productivity space and their subscriber counts",
  "Create a 30-day social media content calendar for my AI startup",
];

const steps: { step: string; title: SiteMessage; desc: SiteMessage; color: string }[] = [
  {
    step: "1",
    title: "Connect Claude Code",
    desc: "Create a key in Nirlo and install the plugin. The guide shows you how.",
    color: "#EF4444",
  },
  {
    step: "2",
    title: "See what was done",
    desc: "Open Agent activity: each action, its time and whether it worked.",
    color: "#f59e0b",
  },
  {
    step: "3",
    title: "Stay in charge",
    desc: "With Pro, approve risky commands from your computer or your phone.",
    color: "#10b981",
  },
];

// Marketing surface moved off the home page per ROADMAP.md Track B.1 (MiniMax-style
// minimal home = nav + centered input only). It opens on what Nirlo controls, then the chat.
export function AboutView({ locale }: { locale: Locale }) {
  const t = siteTranslator(locale);
  return (
    <div lang={locale} className="min-h-screen bg-quill-bg text-quill-text overflow-x-hidden">
      <SiteLanguage locale={locale} />
      {/* Nav */}
      <nav className="fixed top-0 left-0 right-0 z-50 glass hero-nav-glass border-b border-quill-border">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between">
          <Link href={sitePath(locale, "/")} className="flex items-center gap-2.5">
            <NirloWordmark height={26} />
          </Link>

          <div className="hidden md:flex items-center gap-6 text-sm text-quill-muted">
            <a href="#control" className="hover:text-quill-text transition-colors">{t("Control")}</a>
            <a href="#features" className="hover:text-quill-text transition-colors">{t("Features")}</a>
            <a href="#how-it-works" className="hover:text-quill-text transition-colors">{t("How it works")}</a>
          </div>

          <div className="flex items-center gap-2">
            <ThemeToggle className="h-9 w-9" />
            <Link
              href="/login"
              className="max-sm:hidden flex items-center h-9 px-3 rounded-xl text-sm text-quill-muted hover:text-quill-text hover:bg-quill-border transition-all"
            >
              {t("Sign in")}
            </Link>
            <Link
              href="/login?tab=signup"
              className="flex items-center h-9 px-4 rounded-xl bg-quill-accent hover:bg-quill-accent-2 text-white text-sm font-medium transition-all shadow-lg shadow-[var(--color-quill-glow-22)] active:scale-95"
            >
              {t("Try Free")}
            </Link>
          </div>
        </div>
      </nav>

      {/* Hero */}
      <section className="relative pt-20 sm:pt-32 pb-10 sm:pb-24 px-4 sm:px-6 flex flex-col items-center text-center overflow-hidden">
        <div
          className="hero-glow absolute top-0 left-1/2 -translate-x-1/2 w-150 sm:w-200 h-100 sm:h-125 rounded-full opacity-20 pointer-events-none"
          style={{ background: "radial-gradient(ellipse at center, var(--color-quill-accent) 0%, transparent 70%)" }}
        />

        <div className="relative flex items-center gap-2 px-4 py-1.5 rounded-full border border-quill-border-2 bg-quill-glow-10 text-quill-accent-2 text-xs font-medium mb-4 sm:mb-6">
          <span className="w-1.5 h-1.5 rounded-full bg-quill-accent-2 motion-safe:animate-pulse" />
          {t("See what your AI agents do.")}
        </div>

        <h1 className="relative text-4xl sm:text-6xl md:text-7xl font-[family-name:var(--font-sora)] font-semibold tracking-[-0.03em] leading-[1.08] max-w-4xl">
          {t("Your secure control center for AI agents")}
        </h1>

        <p className="relative mt-4 sm:mt-6 text-base sm:text-xl text-quill-muted max-w-2xl leading-relaxed px-2">
          {t("Nirlo keeps a log of what Claude Code does. With Pro, approve the risky commands it recognises, or stop the agent. A chat to research, write and build is also included.")}
        </p>

        <div className="relative flex items-center gap-3 mt-6 sm:mt-10">
          <Link
            href="/login?tab=signup"
            className="inline-flex items-center gap-2.5 px-7 py-3.5 rounded-2xl bg-quill-accent hover:bg-quill-accent-2 text-white font-semibold text-base transition-all shadow-2xl shadow-[rgba(239,68,68,0.4)] active:scale-95"
          >
            {t("Start Free")}
          </Link>
          <Link
            href={sitePath(locale, "/")}
            className="inline-flex items-center gap-2 px-6 py-3.5 rounded-2xl border border-quill-border hover:border-quill-border-2 text-quill-text-2 hover:text-quill-text font-medium text-base transition-all"
          >
            {t("Try the composer")}
          </Link>
        </div>
      </section>

      {/* Control */}
      <section id="control" className="px-4 sm:px-6 pb-16 sm:pb-24 max-w-6xl mx-auto">
        <h2 className="text-center text-3xl sm:text-4xl font-bold tracking-tight mb-10 sm:mb-12">{t("What you control")}</h2>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 sm:gap-5">
          {controls.map((control) => (
            <div key={control.title} className="p-5 sm:p-6 rounded-2xl border border-quill-border bg-quill-surface-2">
              <div className="w-10 h-10 rounded-xl flex items-center justify-center mb-4 bg-quill-glow-10 text-quill-accent-2">
                {control.icon}
              </div>
              <h3 className="font-semibold text-quill-text mb-2">{t(control.title)}</h3>
              <p className="text-sm text-quill-muted leading-relaxed">{t(control.description)}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Features */}
      <section id="features" className="px-4 sm:px-6 py-16 sm:py-24 max-w-6xl mx-auto border-t border-quill-border">
        <div className="text-center mb-12 sm:mb-16">
          <h2 className="text-3xl sm:text-4xl font-bold tracking-tight">{t("And a chat to research, write and build")}</h2>
          <p className="mt-4 text-quill-muted text-base sm:text-lg max-w-xl mx-auto">
            {t("Ask for a result, inspect it in Canvas, and iterate.")}
          </p>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-5">
          {capabilities.map((cap) => (
            <div key={cap.title} className="p-5 sm:p-6 rounded-2xl border border-quill-border bg-quill-surface-2 hover:border-quill-border-2 transition-all duration-200 group">
              <div className="w-10 h-10 rounded-xl flex items-center justify-center mb-4 transition-all group-hover:scale-110" style={{ background: `${cap.color}15`, color: cap.color }}>
                {cap.icon}
              </div>
              <h3 className="font-semibold text-quill-text mb-2">{t(cap.title)}</h3>
              <p className="text-sm text-quill-muted leading-relaxed">{t(cap.description)}</p>
            </div>
          ))}
        </div>
      </section>

      {/* How it works */}
      <section id="how-it-works" className="px-4 sm:px-6 py-16 sm:py-24">
        <div className="max-w-5xl mx-auto">
          <div className="text-center mb-12 sm:mb-16">
            <h2 className="text-3xl sm:text-4xl font-bold tracking-tight">{t("How Nirlo works")}</h2>
            <p className="mt-4 text-quill-muted text-base sm:text-lg">{t("From your first agent to your first approval, in three steps.")}</p>
          </div>

          <div className="flex flex-col md:flex-row gap-4 md:gap-0 items-stretch">
            {steps.map((item, i) => (
              <div key={item.step} className="flex flex-col md:flex-row md:flex-1 items-stretch">
                <div
                  className="flex-1 relative flex flex-col gap-4 p-6 sm:p-7 rounded-2xl border bg-quill-surface-2 transition-all duration-200 hover:scale-[1.01]"
                  style={{ borderColor: `${item.color}30` }}
                >
                  <div
                    className="w-9 h-9 rounded-xl flex items-center justify-center text-sm font-black shrink-0"
                    style={{ background: `${item.color}20`, color: item.color, border: `1px solid ${item.color}40` }}
                  >
                    {item.step}
                  </div>

                  <div>
                    <h3 className="text-lg font-bold text-quill-text mb-2">{t(item.title)}</h3>
                    <p className="text-sm text-quill-muted leading-relaxed">{t(item.desc)}</p>
                  </div>

                  <div
                    className="absolute bottom-0 left-6 right-6 h-px rounded-full opacity-60"
                    style={{ background: `linear-gradient(to right, transparent, ${item.color}, transparent)` }}
                  />
                </div>

                {i < 2 && (
                  <div className="hidden md:flex items-center justify-center w-10 shrink-0">
                    <ArrowRightIcon className="h-5 w-5 text-quill-border-2" aria-hidden="true" />
                  </div>
                )}
                {i < 2 && (
                  <div className="flex md:hidden items-center justify-center h-8 shrink-0">
                    <ArrowDownIcon className="h-5 w-5 text-quill-border-2" aria-hidden="true" />
                  </div>
                )}
              </div>
            ))}
          </div>

          <div className="mt-10 sm:mt-12 flex flex-wrap justify-center gap-3 text-center">
            <Link
              href="/docs/connect-claude-code"
              className="inline-flex items-center justify-center px-7 py-3.5 rounded-2xl bg-quill-accent hover:bg-quill-accent-2 text-white font-semibold text-base transition-all active:scale-95"
            >
              {t("Connect Claude Code")}
            </Link>
            <WebsiteOnly>
              <Link
                href={sitePath(locale, "/pricing")}
                className="inline-flex items-center justify-center gap-2 px-7 py-3.5 rounded-2xl border border-quill-border hover:border-quill-border-2 text-quill-text-2 hover:text-quill-text font-medium text-base transition-all"
              >
                {t("See Pricing")}
                <ArrowRightIcon className="h-4 w-4" aria-hidden="true" />
              </Link>
            </WebsiteOnly>
          </div>
          {locale === "fr" && <p className="mt-4 text-center text-xs text-quill-muted">Le guide pour connecter Claude Code est en anglais.</p>}
        </div>
      </section>

      {/* Example tasks */}
      <section id="examples" className="px-4 sm:px-6 py-16 sm:py-24 bg-quill-surface-2 border-y border-quill-border">
        <div className="max-w-6xl mx-auto">
          <div className="text-center mb-10 sm:mb-12">
            <h2 className="text-3xl sm:text-4xl font-bold tracking-tight">{t("What can you ask Nirlo?")}</h2>
            <p className="mt-4 text-quill-muted text-base sm:text-lg">{t("A few examples to start from.")}</p>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {exampleTasks.map((task) => (
              <Link
                key={task}
                href="/login?tab=signup"
                className="flex items-center gap-4 px-4 sm:px-5 py-4 rounded-2xl border border-quill-border bg-quill-bg hover:border-quill-border-2 hover:bg-quill-glow-10 transition-all duration-200 group text-left"
              >
                <div className="w-8 h-8 rounded-xl bg-quill-glow-10 flex items-center justify-center shrink-0 text-quill-accent-2 group-hover:bg-quill-border transition-colors">
                  <PlayIcon className="h-3.5 w-3.5" aria-hidden="true" />
                </div>
                <p className="text-sm text-quill-text-2 group-hover:text-quill-text transition-colors leading-snug">{t(task)}</p>
              </Link>
            ))}
          </div>
        </div>
      </section>

      {/* CTA */}
      <section className="px-4 sm:px-6 py-16 sm:py-24 relative overflow-hidden">
        <div className="absolute inset-0 opacity-10 pointer-events-none" style={{ background: "radial-gradient(ellipse at 50% 50%, var(--color-quill-accent) 0%, transparent 70%)" }} />
        <div className="relative max-w-2xl mx-auto text-center">
          <h2 className="text-3xl sm:text-5xl font-bold tracking-tight mb-5 sm:mb-6">
            {t("Start free today")}
          </h2>
          <WebsiteOnly>
            <p className="text-quill-muted text-base sm:text-lg mb-8 sm:mb-10">
              {t("Start with a 7-day Pro trial once your email address is confirmed: approve or stop Claude Code, no card required.")}
            </p>
          </WebsiteOnly>
          <Link
            href="/login?tab=signup"
            className="inline-flex items-center gap-2.5 px-7 sm:px-8 py-3.5 sm:py-4 rounded-2xl bg-quill-accent hover:bg-quill-accent-2 text-white font-semibold text-base sm:text-lg transition-all shadow-2xl shadow-[rgba(239,68,68,0.4)] active:scale-95"
          >
            {t("Start Free")}
          </Link>
        </div>
      </section>

      {/* Footer */}
      <footer className="border-t border-quill-border px-4 sm:px-6 py-8">
        <MobileFooter locale={locale} page="/about" />
        <div className="max-w-6xl mx-auto flex items-center justify-between gap-4 max-xl:hidden">
          <div className="flex items-center gap-2">
            <NirloWordmark height={20} />
          </div>
          <p className="text-xs text-quill-muted text-center"><Copyright />. {t("Secure control center for AI agents.")}</p>
          <FooterLinks locale={locale} page="/about" />
        </div>
      </footer>
    </div>
  );
}
