import { HomeView } from "@/components/site/HomeView";
import { frenchMetadata } from "@/lib/seo/site";

export const metadata = frenchMetadata({
  page: "/",
  title: "Nirlo — Poste de contrôle sécurisé pour agents IA",
  shareTitle: "Nirlo — Recherchez, écrivez et créez dans un seul chat",
  description:
    "Cherchez avec des sources citées, écrivez, créez des pages et des applications avec aperçu, dans un seul chat. Nirlo choisit le bon modèle pour chaque message.",
});

export default function FrenchHomePage() {
  return <HomeView locale="fr" />;
}
