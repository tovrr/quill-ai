import Link from "next/link";
import { DocsExplorer, type DocsSection } from "@/components/docs/DocsExplorer";
import { SiteLanguage } from "@/components/site/SiteLanguage";
import { SocialLinks } from "@/components/site/SocialLinks";
import { NirloWordmark } from "@/components/ui/QuillLogo";
import { GUIDES, type Guide } from "@/lib/docs/guides";
import { englishMetadata } from "@/lib/seo/site";

export const metadata = englishMetadata({
  path: "/docs",
  title: "Documentation — Nirlo",
  description: "Short guides to Nirlo: your first task, Autopilot, agent activity, plans and usage limits.",
});

const CATEGORIES: { category: Guide["category"]; color: string }[] = [
  { category: "Getting Started", color: "#EF4444" },
  { category: "Control", color: "#10b981" },
  { category: "Account & Billing", color: "#06b6d4" },
];

const sections: DocsSection[] = CATEGORIES.map(({ category, color }) => ({
  category,
  color,
  articles: GUIDES.filter((guide) => guide.category === category).map(({ title, desc, slug }) => ({
    title,
    desc,
    slug,
    published: true,
  })),
}));

export default function DocsPage() {
  return (
    <div className="min-h-screen bg-quill-bg text-quill-text">
      <SiteLanguage locale="en" />
      {/* Nav */}
      <nav className="border-b border-quill-border px-4 sm:px-6 h-14 flex items-center justify-between">
        <Link href="/" className="flex items-center gap-2.5">
          <NirloWordmark height={24} />
        </Link>
        <div className="flex items-center gap-4">
          <Link href="/" className="text-xs text-quill-muted hover:text-quill-text transition-colors hidden sm:block">← Home</Link>
          <Link
            href="/login?tab=signup"
            className="flex items-center h-8 px-3 rounded-lg bg-quill-accent hover:bg-quill-accent-2 text-white text-xs font-medium transition-all"
          >
            Try free
          </Link>
        </div>
      </nav>

      {/* Hero */}
      <div className="border-b border-quill-border px-4 sm:px-6 py-12 sm:py-16 text-center" style={{ background: "radial-gradient(ellipse at 50% 0%, rgba(239,68,68,0.06) 0%, transparent 70%)" }}>
        <h1 className="text-3xl sm:text-4xl font-[family-name:var(--font-sora)] font-semibold tracking-[-0.03em] mb-3">Documentation</h1>
        <p className="text-quill-muted text-base sm:text-lg max-w-xl mx-auto">
          Short guides to using Nirlo and keeping it under control.
        </p>

        <DocsExplorer sections={sections} />
      </div>

      {/* Bottom note */}
      <main className="max-w-5xl mx-auto px-4 sm:px-6 py-10 sm:py-14">
        <div className="pt-8 border-t border-quill-border text-center">
          <p className="text-sm text-quill-muted">
            Can&apos;t find what you&apos;re looking for?{" "}
            <a href="mailto:support@nirlo.app" className="text-quill-accent hover:underline">
              Contact support
            </a>
          </p>
          <div className="flex items-center justify-center gap-5 mt-4 text-xs text-quill-muted">
            <Link href="/privacy" className="hover:text-quill-muted transition-colors">Privacy</Link>
            <Link href="/terms" className="hover:text-quill-muted transition-colors">Terms</Link>
            <Link href="/" className="hover:text-quill-muted transition-colors">Home</Link>
            <SocialLinks locale="en" />
          </div>
        </div>
      </main>
    </div>
  );
}
