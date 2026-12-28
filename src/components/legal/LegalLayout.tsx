import Link from "next/link";
import { SiteLanguage } from "@/components/site/SiteLanguage";
import { SocialLinks } from "@/components/site/SocialLinks";
import { NirloWordmark } from "@/components/ui/QuillLogo";

interface Section {
  title: string;
  content: string | string[];
}

interface LegalLayoutProps {
  title: string;
  subtitle: string;
  lastUpdated: string;
  sections: Section[];
}

export function LegalLayout({ title, subtitle, lastUpdated, sections }: LegalLayoutProps) {
  return (
    <div className="min-h-screen bg-quill-bg text-quill-text">
      <SiteLanguage locale="en" />
      {/* Nav */}
      <nav className="border-b border-quill-border px-4 sm:px-6 h-14 flex items-center justify-between max-w-4xl mx-auto">
        <Link href="/" className="flex items-center gap-2.5">
          <NirloWordmark height={24} />
        </Link>
        <Link href="/" className="text-xs text-quill-muted hover:text-quill-text transition-colors">
          ← Back to home
        </Link>
      </nav>

      <main className="max-w-3xl mx-auto px-4 sm:px-6 py-12 sm:py-16">
        {/* Header */}
        <div className="mb-10 pb-8 border-b border-quill-border">
          <h1 className="text-3xl sm:text-4xl font-[family-name:var(--font-sora)] font-semibold tracking-[-0.03em] mb-3">{title}</h1>
          <p className="text-quill-muted text-base">{subtitle}</p>
          <p className="text-xs text-quill-muted mt-3">Last updated: {lastUpdated}</p>
        </div>

        {/* Sections */}
        <div className="space-y-10">
          {sections.map((section, i) => (
            <section key={i}>
              <h2 className="text-lg font-semibold text-quill-text mb-3 flex items-center gap-2">
                <span
                  className="w-5 h-5 rounded-md flex items-center justify-center text-[10px] font-black shrink-0 bg-quill-glow-10 text-quill-accent border border-quill-glow-border"
                >
                  {i + 1}
                </span>
                {section.title}
              </h2>
              {Array.isArray(section.content) ? (
                <ul className="space-y-2">
                  {section.content.map((item, j) => (
                    <li key={j} className="flex items-start gap-2.5 text-sm text-quill-muted leading-relaxed">
                      <span className="w-1 h-1 rounded-full bg-quill-accent shrink-0 mt-2" />
                      {item}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-quill-muted leading-relaxed">{section.content}</p>
              )}
            </section>
          ))}
        </div>

        {/* Footer note */}
        <div className="mt-16 pt-8 border-t border-quill-border">
          <p className="text-xs text-quill-muted leading-relaxed">
            Questions? Contact us at{" "}
            <a href="mailto:legal@nirlo.app" className="text-quill-accent hover:underline">
              legal@nirlo.app
            </a>
          </p>
          <div className="flex flex-wrap gap-x-4 gap-y-1 mt-4">
            <Link href="/privacy" className="text-xs text-quill-muted hover:text-quill-text transition-colors">Privacy Policy</Link>
            <Link href="/terms" className="text-xs text-quill-muted hover:text-quill-text transition-colors">Terms of Service</Link>
            <Link href="/docs" className="text-xs text-quill-muted hover:text-quill-text transition-colors">Documentation</Link>
            <SocialLinks locale="en" />
          </div>
        </div>
      </main>
    </div>
  );
}
