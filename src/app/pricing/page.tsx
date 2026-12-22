import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeftIcon, CheckIcon } from "@heroicons/react/24/outline";
import { QuillLogo } from "@/components/ui/QuillLogo";
import { CheckoutButton } from "@/components/pricing/CheckoutButton";
import { CHECKOUT_OPEN } from "@/lib/stripe/checkout-open";
import { PLANS } from "@/lib/stripe/types";

export const metadata: Metadata = {
  title: "Pricing — Nirlo",
  description:
    "Start free with Fast mode, web search with sources and the app builder. Upgrade to Pro for Think and Pro modes and higher limits.",
};

function Check({ color }: { color: string }) {
  return <CheckIcon className="mt-0.5 h-3.5 w-3.5 shrink-0" style={{ color }} />;
}

export default function PricingPage() {
  return (
    <div className="min-h-screen bg-quill-bg text-quill-text">
      {/* Nav */}
      <nav className="border-b border-quill-border px-4 sm:px-6 h-14 flex items-center justify-between">
        <Link href="/" className="flex items-center gap-2.5">
          <QuillLogo size={22} />
          <span className="text-sm font-semibold gradient-text tracking-tight">Nirlo</span>
        </Link>
        <div className="flex items-center gap-3">
          <Link
            href="/"
            className="hidden sm:inline-flex items-center h-9 px-3 rounded-xl text-sm text-quill-muted hover:text-quill-text hover:bg-quill-border transition-all"
          >
            <ArrowLeftIcon className="mr-1.5 h-3.5 w-3.5" />
            Home
          </Link>
          <Link
            href="/login"
            className="flex items-center h-9 px-4 rounded-xl bg-quill-accent hover:bg-quill-accent-2 text-white text-sm font-medium transition-all shadow-lg shadow-[var(--color-quill-glow-22)] active:scale-95"
          >
            Try Free
          </Link>
        </div>
      </nav>

      {/* Header */}
      <div
        className="px-4 sm:px-6 pt-14 sm:pt-20 pb-12 text-center"
        style={{ background: "radial-gradient(ellipse at 50% 0%, rgba(239,68,68,0.07) 0%, transparent 65%)" }}
      >
        <h1 className="text-3xl sm:text-5xl font-bold tracking-tight mb-4">Simple pricing</h1>
        <p className="text-quill-muted text-base sm:text-lg max-w-lg mx-auto">
          Start free. Upgrade when you need deeper reasoning and higher daily limits.
        </p>
        <p className="mt-3 text-xs text-quill-accent font-medium">
          No hidden fees. Every new account gets a 7-day Pro trial.
        </p>
      </div>

      {/* Plans */}
      <div className="px-4 sm:px-6 pb-16 sm:pb-24 max-w-5xl mx-auto">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 sm:gap-6 items-start">
          {/* Free */}
          <div className="flex flex-col p-6 rounded-2xl border border-quill-border bg-quill-surface-2">
            <p className="text-xs font-semibold uppercase tracking-widest text-quill-muted mb-3">Free</p>
            <div className="flex items-end gap-1 mb-1">
              <span className="text-4xl font-black text-quill-text">${PLANS.FREE.price}</span>
              <span className="text-sm text-quill-muted mb-1">/mo</span>
            </div>
            <p className="text-xs text-quill-muted mb-6">No credit card required</p>
            <Link
              href="/login"
              className="flex items-center justify-center h-10 rounded-xl border border-quill-border text-sm font-medium text-quill-muted hover:border-quill-border-2 hover:text-quill-text transition-all mb-6"
            >
              Get started
            </Link>
            <ul className="space-y-3">
              {PLANS.FREE.features.map((f) => (
                <li key={f} className="flex items-start gap-2.5 text-sm text-quill-muted">
                  <Check color="var(--color-quill-border-2)" />
                  {f}
                </li>
              ))}
            </ul>
          </div>

          {/* Pro */}
          <div className="flex flex-col p-6 rounded-2xl border-2 border-quill-accent bg-quill-surface-2 relative">
            <div className="absolute -top-3.5 left-1/2 -translate-x-1/2 px-3 py-1 rounded-full bg-quill-accent text-white text-[11px] font-bold tracking-wide whitespace-nowrap">
              MOST POPULAR
            </div>
            <p className="text-xs font-semibold uppercase tracking-widest text-quill-accent mb-3">{PLANS.PRO.name}</p>
            <div className="flex items-end gap-1 mb-1">
              <span className="text-4xl font-black text-quill-text">${PLANS.PRO.price}</span>
              <span className="text-sm text-quill-muted mb-1">/mo</span>
            </div>
            <p className="text-xs text-quill-muted mb-6">
              {CHECKOUT_OPEN ? "Billed monthly · Cancel anytime" : "Pro subscriptions are not open yet"}
            </p>
            {CHECKOUT_OPEN ? (
              <CheckoutButton plan="pro" />
            ) : (
              <span
                aria-disabled="true"
                className="flex items-center justify-center h-10 rounded-xl border border-quill-border text-sm font-medium text-quill-muted mb-6 cursor-not-allowed"
              >
                Coming soon
              </span>
            )}
            <ul className="space-y-3">
              {PLANS.PRO.features.map((f) => (
                <li key={f} className="flex items-start gap-2.5 text-sm text-quill-text">
                  <Check color="var(--color-quill-accent)" />
                  {f}
                </li>
              ))}
            </ul>
          </div>

          {/* Team */}
          <div
            className="flex flex-col p-6 rounded-2xl border border-[var(--color-quill-yellow)]/30 bg-quill-surface-2"
            style={{ boxShadow: "0 0 40px rgba(245,158,11,0.04)" }}
          >
            <p className="text-xs font-semibold uppercase tracking-widest text-quill-yellow mb-3">{PLANS.TEAM.name}</p>
            <div className="flex items-end gap-1 mb-1">
              <span className="text-4xl font-black text-quill-text">${PLANS.TEAM.price}</span>
              <span className="text-sm text-quill-muted mb-1">/mo</span>
            </div>
            <p className="text-xs text-quill-muted mb-6">Team features are not available yet</p>
            <span
              aria-disabled="true"
              className="flex items-center justify-center h-10 rounded-xl border border-quill-border text-sm font-medium text-quill-muted mb-6 cursor-not-allowed"
            >
              Coming soon
            </span>
            <ul className="space-y-3">
              {PLANS.TEAM.features.map((f) => (
                <li key={f} className="flex items-start gap-2.5 text-sm text-quill-text">
                  <Check color="var(--color-quill-yellow)" />
                  {f}
                </li>
              ))}
            </ul>
          </div>
        </div>

        {/* FAQ */}
        <div className="mt-16 sm:mt-20 max-w-2xl mx-auto">
          <h2 className="text-xl font-bold text-center mb-8">Frequently asked questions</h2>
          <div className="space-y-5">
            {[
              {
                q: "Can I cancel anytime?",
                a: "Yes. Cancel from Settings → Billing at any time. Your plan stays active until the end of the current billing period — no partial refunds.",
              },
              {
                q: "What does the free trial include?",
                a: "Every new account gets 7 days of Pro: Think and Pro modes, Auto mode and higher limits. No card required.",
              },
              {
                q: "What happens when I hit my message limit?",
                a: CHECKOUT_OPEN
                  ? "Limits are daily: you can send messages again the next day, or upgrade to Pro for higher limits right away."
                  : "Limits are daily: you can send messages again the next day.",
              },
              {
                q: "Is there a monthly limit too?",
                a: "Yes. On top of the daily limits, each plan has a fair-use monthly usage limit. You can see your usage this month in Settings. It resets on the 1st of each month (UTC).",
              },
              {
                q: "Is there an annual discount?",
                a: "Annual billing with savings is on the roadmap. Join now and we will notify you when annual plans launch.",
              },
              {
                q: "Can I customize output behavior?",
                a: "Yes. Pick a preset or write your own instructions, and Nirlo applies them to your chats.",
              },
            ].map(({ q, a }) => (
              <div key={q} className="border-b border-quill-border pb-5">
                <p className="text-sm font-semibold text-quill-text mb-2">{q}</p>
                <p className="text-sm text-quill-muted leading-relaxed">{a}</p>
              </div>
            ))}
          </div>
        </div>

        {/* Footer links */}
        <div className="mt-14 pt-8 border-t border-quill-border flex flex-col sm:flex-row items-center justify-between gap-4">
          <div className="flex items-center gap-2">
            <QuillLogo size={16} />
            <span className="text-xs font-semibold gradient-text">Nirlo</span>
          </div>
          <p className="text-xs text-quill-muted">© 2026 Nirlo</p>
          <div className="flex gap-5 text-xs text-quill-muted">
            <Link href="/pricing" className="hover:text-quill-text transition-colors">
              Pricing
            </Link>
            <Link href="/docs" className="hover:text-quill-text transition-colors">
              Docs
            </Link>
            <Link href="/privacy" className="hover:text-quill-text transition-colors">
              Privacy
            </Link>
            <Link href="/terms" className="hover:text-quill-text transition-colors">
              Terms
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
