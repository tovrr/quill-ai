import { ChangelogView } from "@/components/site/ChangelogView";
import { frenchMetadata } from "@/lib/seo/site";

export const metadata = frenchMetadata({
  page: "/changelog",
  title: "Nouveautés — Nirlo",
  description: "Les dernières fonctions de Nirlo\u00a0: Claude Code, Autopilot, le chat et la création d’applications, jour par jour.",
});

export default function FrenchChangelogPage() {
  return <ChangelogView locale="fr" />;
}
