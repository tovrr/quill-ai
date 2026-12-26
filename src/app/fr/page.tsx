import { HomeView } from "@/components/site/HomeView";
import { frenchMetadata } from "@/lib/seo/site";

export const metadata = frenchMetadata({
  page: "/",
  title: "Nirlo — Poste de contrôle sécurisé pour agents IA",
  shareTitle: "Nirlo — Voyez ce que font vos agents IA",
  description:
    "Voyez ce que font vos agents IA\u00a0: connectez Claude Code, approuvez les tâches programmées et gardez un seul journal.",
});

export default function FrenchHomePage() {
  return <HomeView locale="fr" />;
}
