import { DeleteAccountView } from "@/components/site/DeleteAccountView";
import { frenchMetadata } from "@/lib/seo/site";

export const metadata = frenchMetadata({
  page: "/delete-account",
  title: "Supprimer votre compte Nirlo",
  description:
    "Comment supprimer votre compte Nirlo et ses données, sur le site ou par e-mail. Vous n’avez pas besoin de l’appli.",
});

export default function FrenchDeleteAccountPage() {
  return <DeleteAccountView locale="fr" />;
}
