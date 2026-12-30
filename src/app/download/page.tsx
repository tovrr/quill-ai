import type { Metadata } from "next";
import { DownloadView } from "@/components/site/DownloadView";
import { siteAlternates } from "@/lib/seo/site";

export const metadata: Metadata = {
  title: "Install Nirlo — On Your Phone and Computer",
  description: "Install Nirlo from your browser, on your phone and your computer. The Android, computer and command line apps are coming.",
  alternates: siteAlternates("en", "/download"),
};

export default function DownloadPage() {
  return <DownloadView locale="en" />;
}
