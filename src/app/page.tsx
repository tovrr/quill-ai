import type { Metadata } from "next";
import { HomeView } from "@/components/site/HomeView";
import { X_HANDLE } from "@/lib/seo/organization";
import { siteAlternates } from "@/lib/seo/site";

export const metadata: Metadata = {
  title: "Nirlo — Secure Control Center for AI Agents",
  description:
    "See what your AI agents do: connect Claude Code, approve scheduled tasks and keep one activity log.",
  keywords: [
    "AI agent",
    "AI agent control center",
    "AI agent activity log",
    "Claude Code",
    "Nirlo",
    "AI task automation",
  ],
  openGraph: {
    title: "Nirlo — See what your AI agents do",
    description:
      "See what your AI agents do: connect Claude Code, approve scheduled tasks and keep one activity log.",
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
    site: X_HANDLE,
    title: "Nirlo — Secure Control Center for AI Agents",
    description: "See what your AI agents do: connect Claude Code, approve scheduled tasks and keep one activity log.",
    images: ["/twitter-image"],
  },
  alternates: siteAlternates("en", "/"),
};

export default function HomePage() {
  return <HomeView locale="en" />;
}
