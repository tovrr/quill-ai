import type { Metadata } from "next";
import { AboutView } from "@/components/site/AboutView";
import { siteAlternates } from "@/lib/seo/site";

export const metadata: Metadata = {
  title: "About Nirlo — Secure Control Center for AI Agents",
  description:
    "Nirlo is a secure control center for AI agents: research with cited sources, write, build pages and apps you can preview, and schedule tasks with Autopilot.",
  alternates: siteAlternates("en", "/about"),
};

export default function AboutPage() {
  return <AboutView locale="en" />;
}
