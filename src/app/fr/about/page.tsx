import { AboutView } from "@/components/site/AboutView";
import { frenchMetadata } from "@/lib/seo/site";

export const metadata = frenchMetadata({
  page: "/about",
  title: "À propos de Nirlo — Poste de contrôle sécurisé pour agents IA",
  description:
    "Nirlo est un poste de contrôle sécurisé pour agents IA\u00a0: cherchez avec des sources citées, écrivez, créez des pages et des applications avec aperçu, et programmez des tâches avec Autopilot.",
});

export default function FrenchAboutPage() {
  return <AboutView locale="fr" />;
}
