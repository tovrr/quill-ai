import Link from "next/link";
import { QuillLogo } from "@/components/ui/QuillLogo";
import { getTranslator } from "@/lib/i18n/server";
import { sitePath } from "@/lib/i18n/site-path";

export default async function NotFound() {
  const { locale, t } = await getTranslator();
  return (
    <div className="min-h-screen bg-quill-bg flex items-center justify-center px-4">
      <div className="flex flex-col items-center gap-6 text-center max-w-md">
        <div className="w-14 h-14 rounded-2xl bg-quill-surface border border-quill-border flex items-center justify-center">
          <QuillLogo size={30} />
        </div>

        <div>
          <p className="text-6xl font-bold text-quill-border mb-4 select-none">404</p>
          <h1 className="text-2xl font-bold text-quill-text mb-2">{t("Page not found")}</h1>
          <p className="text-sm text-quill-muted leading-relaxed">
            {t("The page you're looking for doesn't exist or has been moved.")}
          </p>
        </div>

        <div className="flex items-center gap-3">
          <Link
            href="/agent"
            className="px-5 py-2.5 rounded-xl bg-quill-accent hover:bg-quill-accent-2 text-white text-sm font-medium transition-colors"
          >
            {t("Open Nirlo")}
          </Link>
          <Link
            href={sitePath(locale, "/")}
            className="px-5 py-2.5 rounded-xl border border-quill-border hover:border-quill-border-2 text-quill-muted hover:text-quill-text text-sm font-medium transition-all"
          >
            {t("Go home")}
          </Link>
        </div>
      </div>
    </div>
  );
}
