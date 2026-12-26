import { AboutView } from "@/components/site/AboutView";
import { englishMetadata } from "@/lib/seo/site";

export const metadata = englishMetadata({
  path: "/about",
  title: "About Nirlo — Secure Control Center for AI Agents",
  description:
    "Nirlo is a secure control center for AI agents: research with cited sources, write, build pages and apps you can preview, and schedule tasks with Autopilot.",
});

export default function AboutPage() {
  return <AboutView locale="en" />;
}
