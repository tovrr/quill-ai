import { siteTranslator } from "@/lib/i18n/site";
import type { Locale } from "@/lib/i18n/translate";
import { LINKEDIN_URL, X_URL } from "@/lib/seo/organization";

/** The profiles of Nirlo, in the footer of the public pages. "X" alone says nothing when read aloud. */
export function SocialLinks({ locale }: { locale: Locale }) {
  const t = siteTranslator(locale);
  const className = "text-xs text-quill-muted hover:text-quill-text transition-colors";
  return (
    <>
      <a href={LINKEDIN_URL} aria-label={t("Nirlo on LinkedIn")} className={className}>
        LinkedIn
      </a>
      <a href={X_URL} aria-label={t("Nirlo on X")} className={className}>
        X
      </a>
    </>
  );
}
