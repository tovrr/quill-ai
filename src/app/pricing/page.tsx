import { PricingView } from "@/components/site/PricingView";
import { englishMetadata } from "@/lib/seo/site";

export const metadata = englishMetadata({
  path: "/pricing",
  title: "Pricing — Nirlo",
  description:
    "See what Claude Code does for free. With Pro, approve its risky commands or stop it. Chat, web search and app builder included.",
});

export default function PricingPage() {
  return <PricingView locale="en" />;
}
