import { SecurityView } from "@/components/site/SecurityView";
import { englishMetadata } from "@/lib/seo/site";

export const metadata = englishMetadata({
  path: "/security",
  title: "Security — Nirlo",
  description: "What Nirlo sees, what it blocks, and what it does not block.",
});

export default function SecurityPage() {
  return <SecurityView locale="en" />;
}
