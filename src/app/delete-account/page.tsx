import { DeleteAccountView } from "@/components/site/DeleteAccountView";
import { englishMetadata } from "@/lib/seo/site";

export const metadata = englishMetadata({
  path: "/delete-account",
  title: "Delete your Nirlo account",
  description: "How to delete your Nirlo account and its data, on the website or by email. You do not need the app.",
});

export default function DeleteAccountPage() {
  return <DeleteAccountView locale="en" />;
}
