import { PricingView } from "@/components/site/PricingView";
import { frenchMetadata } from "@/lib/seo/site";

export const metadata = frenchMetadata({
  page: "/pricing",
  title: "Tarifs — Nirlo",
  description:
    "Voyez gratuitement ce que fait Claude Code. Avec Pro, approuvez ses commandes risquées ou arrêtez-le. Chat, recherche web et création d’applications inclus.",
});

export default function FrenchPricingPage() {
  return <PricingView locale="fr" />;
}
