import { AboutView } from "@/components/site/AboutView";
import { englishMetadata } from "@/lib/seo/site";

export const metadata = englishMetadata({
  path: "/about",
  title: "About Nirlo — Secure Control Center for AI Agents",
  description:
    "Nirlo shows what Claude Code does and, with Pro, lets you approve its risky commands or stop it. A chat to research, write and build is included.",
});

export default function AboutPage() {
  return <AboutView locale="en" />;
}
