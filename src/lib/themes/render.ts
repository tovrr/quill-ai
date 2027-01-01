import type { Locale } from "@/lib/i18n/translate";
import type { Theme, ThemeId, ThemeValues } from "@/lib/themes/catalog";
import { atelier } from "@/lib/themes/pages/atelier";
import { auberge } from "@/lib/themes/pages/auberge";
import { circuit } from "@/lib/themes/pages/circuit";
import { grandeTable } from "@/lib/themes/pages/grande-table";
import { siteOf, type Site } from "@/lib/themes/parts";

const PAGES: Record<ThemeId, (site: Site) => string> = { atelier, circuit, auberge, "grande-table": grandeTable };

export function renderTheme(theme: Theme, values: ThemeValues, locale: Locale): string {
  return PAGES[theme.id](siteOf(values, locale));
}

/** The two messages that open a conversation with the site in its Canvas, as if the chat had made it. */
export function themeConversation(theme: Theme, values: ThemeValues, locale: Locale): { title: string; request: string; answer: string } {
  const fr = locale === "fr";
  const artifact = { artifactVersion: 1, type: "page", title: values.name, payload: { html: renderTheme(theme, values, locale) } };
  // "<" would let a name close the envelope.
  const json = JSON.stringify(artifact, null, 2).replaceAll("</quill-artifact", "<\\/quill-artifact");
  return {
    title: values.name,
    request: fr ? `Utiliser le thème « ${theme.name} » pour ${values.name}` : `Use the “${theme.name}” theme for ${values.name}`,
    answer: `<quill-artifact>\n${json}\n</quill-artifact>`,
  };
}
