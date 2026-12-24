import { PricingView } from "@/components/site/PricingView";
import { frenchMetadata } from "@/lib/seo/site";

export const metadata = frenchMetadata({
  page: "/pricing",
  title: "Tarifs — Nirlo",
  description:
    "Commencez gratuitement avec le mode Rapide, la recherche web avec sources et la création d’applications. Passez à Pro pour les modes Réflexion et Pro et des limites plus élevées.",
});

export default function FrenchPricingPage() {
  return <PricingView locale="fr" />;
}
