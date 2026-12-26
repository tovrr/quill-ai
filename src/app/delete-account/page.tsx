import type { Metadata } from "next";
import { DeleteAccountView } from "@/components/site/DeleteAccountView";
import { siteAlternates } from "@/lib/seo/site";

export const metadata: Metadata = {
  title: "Delete your Nirlo account",
  description: "How to delete your Nirlo account and its data, on the website or by email. You do not need the app.",
  alternates: siteAlternates("en", "/delete-account"),
};

export default function DeleteAccountPage() {
  return <DeleteAccountView locale="en" />;
}
