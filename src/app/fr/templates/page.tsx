import { LocaleProvider } from "@/components/LocaleProvider";
import { SiteLanguage } from "@/components/site/SiteLanguage";
import { TemplatesView } from "@/components/templates/TemplatesView";
import { FR } from "@/lib/i18n/fr";
import { getLocaleMessages } from "@/lib/i18n/server";

/** In French whatever the language of the app: the address decides, as on the other /fr pages. */
export default async function FrenchTemplatesPage() {
  // The root layout already sends the French texts when the app is in French.
  const { locale } = await getLocaleMessages();
  const page = (
    <>
      <SiteLanguage locale="fr" />
      <TemplatesView />
    </>
  );
  return locale === "fr" ? page : <LocaleProvider messages={FR}>{page}</LocaleProvider>;
}
