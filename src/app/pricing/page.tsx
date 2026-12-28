import { PricingView } from "@/components/site/PricingView";
import { englishMetadata } from "@/lib/seo/site";

export const metadata = englishMetadata({
  path: "/pricing",
  title: "Pricing — Nirlo",
  description:
    "Start free with Fast mode, web search with sources and the app builder. Pro adds Think and Pro modes and higher limits.",
});

export default function PricingPage() {
  return <PricingView locale="en" />;
}
