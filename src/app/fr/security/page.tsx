import { SecurityView } from "@/components/site/SecurityView";
import { frenchMetadata } from "@/lib/seo/site";

export const metadata = frenchMetadata({
  page: "/security",
  title: "Sécurité — Nirlo",
  description: "Ce que Nirlo voit, ce qu’il bloque, et ce qu’il ne bloque pas.",
});

export default function FrenchSecurityPage() {
  return <SecurityView locale="fr" />;
}
