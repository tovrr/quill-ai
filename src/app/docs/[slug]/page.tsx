import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { WebsiteOnly } from "@/components/AndroidApp";
import { SiteLanguage } from "@/components/site/SiteLanguage";
import { SocialLinks } from "@/components/site/SocialLinks";
import { NirloWordmark } from "@/components/ui/QuillLogo";
import { findGuide, GUIDES } from "@/lib/docs/guides";
import { X_HANDLE } from "@/lib/seo/organization";

type Params = { params: Promise<{ slug: string }> };

// Only the published guides exist: any other address is a 404.
export const dynamicParams = false;

export function generateStaticParams() {
  return GUIDES.map(({ slug }) => ({ slug }));
}

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const guide = findGuide((await params).slug);
  if (!guide) return {};
  const title = `${guide.title} — Nirlo Docs`;
  const url = `https://nirlo.app/docs/${guide.slug}`;
  // A page's openGraph and twitter replace those of the layout: the images are named again.
  return {
    title,
    description: guide.desc,
    alternates: { canonical: url },
    openGraph: { title, description: guide.desc, type: "article", url, images: ["/opengraph-image"] },
    twitter: { card: "summary_large_image", site: X_HANDLE, title, description: guide.desc, images: ["/twitter-image"] },
  };
}

export default async function GuidePage({ params }: Params) {
  const guide = findGuide((await params).slug);
  if (!guide) notFound();

  const link = guide.link && (
    <Link href={guide.link.href} className="py-2 font-medium text-quill-accent hover:underline">
      {guide.link.label} →
    </Link>
  );

  return (
    <div className="min-h-screen bg-quill-bg text-quill-text">
      <SiteLanguage locale="en" />
      <nav className="flex h-14 items-center justify-between border-b border-quill-border px-4 sm:px-6">
        <Link href="/" aria-label="Nirlo home">
          <NirloWordmark height={24} />
        </Link>
        <Link href="/docs" className="py-3 text-sm text-quill-muted transition-colors hover:text-quill-text">
          ← All guides
        </Link>
      </nav>

      <main className="mx-auto max-w-2xl px-4 py-12 sm:px-6 sm:py-16">
        <p className="text-sm text-quill-muted">{guide.category}</p>
        <h1 className="mt-2 text-balance font-[family-name:var(--font-sora)] text-3xl font-semibold tracking-[-0.03em] sm:text-4xl">
          {guide.title}
        </h1>
        <p className="mt-3 text-base text-quill-muted">{guide.desc}</p>

        <div className="mt-10 space-y-9 text-base leading-relaxed">
          {guide.blocks.map((block) => {
            const section = (
              <section key={block.heading}>
                <h2 className="text-lg font-semibold">{block.heading}</h2>
                {block.text?.map((paragraph) => (
                  <p key={paragraph} className="mt-2">
                    {paragraph}
                  </p>
                ))}
                {block.code && (
                  <pre className="mt-3 whitespace-pre-wrap break-words rounded-lg border border-quill-border bg-quill-surface p-4 font-mono text-sm">
                    <code>{block.code}</code>
                  </pre>
                )}
                {block.steps && (
                  <ol className="mt-2 list-decimal space-y-2 pl-5 marker:text-quill-muted">
                    {block.steps.map((step) => (
                      <li key={step}>{step}</li>
                    ))}
                  </ol>
                )}
                {block.points && (
                  <ul className="mt-2 list-disc space-y-2 pl-5 marker:text-quill-muted">
                    {block.points.map((point) => (
                      <li key={point}>{point}</li>
                    ))}
                  </ul>
                )}
              </section>
            );
            return block.websiteOnly ? <WebsiteOnly key={block.heading}>{section}</WebsiteOnly> : section;
          })}
        </div>

        <div className="mt-12 flex flex-col gap-4 border-t border-quill-border pt-6 text-sm sm:flex-row sm:items-center sm:justify-between">
          {guide.link?.href === "/pricing" ? <WebsiteOnly>{link}</WebsiteOnly> : link}
          <a href="mailto:support@nirlo.app" className="py-2 text-quill-muted hover:text-quill-text">
            Contact support
          </a>
        </div>
        <div className="mt-4 flex gap-4">
          <SocialLinks locale="en" />
        </div>
      </main>
    </div>
  );
}
