import { AboutView } from "@/components/site/AboutView";
import { frenchMetadata } from "@/lib/seo/site";

export const metadata = frenchMetadata({
  page: "/about",
  title: "À propos de Nirlo — Poste de contrôle sécurisé pour agents IA",
  description:
    "Nirlo montre ce que fait Claude Code et, avec Pro, vous laisse approuver ses commandes risquées ou l’arrêter. Un chat pour chercher, écrire et créer est inclus.",
});

export default function FrenchAboutPage() {
  return <AboutView locale="fr" />;
}
