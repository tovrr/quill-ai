import { DownloadView } from "@/components/site/DownloadView";
import { frenchMetadata } from "@/lib/seo/site";

export const metadata = frenchMetadata({
  page: "/download",
  title: "Installer Nirlo — Sur votre téléphone et votre ordinateur",
  description:
    "Installez Nirlo depuis votre navigateur, sur téléphone et ordinateur. Les applis Android, ordinateur et ligne de commande arrivent.",
});

export default function FrenchDownloadPage() {
  return <DownloadView locale="fr" />;
}
