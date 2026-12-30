import { DownloadView } from "@/components/site/DownloadView";
import { englishMetadata } from "@/lib/seo/site";

export const metadata = englishMetadata({
  path: "/download",
  title: "Install Nirlo — On Your Phone and Computer",
  description: "Install Nirlo from your browser, on your phone and your computer. The Android, computer and command line apps are coming.",
});

export default function DownloadPage() {
  return <DownloadView locale="en" />;
}
