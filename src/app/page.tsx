import type { Metadata } from "next";
import { HomeView } from "@/components/site/HomeView";
import { siteAlternates } from "@/lib/seo/site";

export const metadata: Metadata = {
  title: "Nirlo — Secure Control Center for AI Agents",
  description:
    "Research with cited sources, write, and build pages and apps you can preview, all in one chat. Nirlo picks the right model for each message.",
  keywords: [
    "AI agent",
    "AI agent control center",
    "autonomous AI",
    "AI research tool",
    "AI coding assistant",
    "Nirlo",
    "AI task automation",
  ],
  openGraph: {
    title: "Nirlo — Research, write and build in one chat",
    description:
      "Research with cited sources, write, and build pages and apps you can preview, all in one chat.",
    type: "website",
    url: "https://nirlo.app",
    images: [
      {
        url: "/opengraph-image",
        width: 1200,
        height: 630,
        alt: "Nirlo social preview",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "Nirlo — Secure Control Center for AI Agents",
    description: "Research with sources, write, and build apps you can preview.",
    images: ["/twitter-image"],
  },
  alternates: siteAlternates("en", "/"),
};

export default function HomePage() {
  return <HomeView locale="en" />;
}
