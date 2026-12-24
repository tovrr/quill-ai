import type { Metadata } from "next";
import { PricingView } from "@/components/site/PricingView";
import { siteAlternates } from "@/lib/seo/site";

export const metadata: Metadata = {
  title: "Pricing — Nirlo",
  description:
    "Start free with Fast mode, web search with sources and the app builder. Upgrade to Pro for Think and Pro modes and higher limits.",
  alternates: siteAlternates("en", "/pricing"),
};

export default function PricingPage() {
  return <PricingView locale="en" />;
}
