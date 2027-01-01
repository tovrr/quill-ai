import { ChangelogView } from "@/components/site/ChangelogView";
import { englishMetadata } from "@/lib/seo/site";

export const metadata = englishMetadata({
  path: "/changelog",
  title: "What’s New — Nirlo",
  description: "The latest features of Nirlo: Claude Code, Autopilot, the chat and the app builder, day by day.",
});

export default function ChangelogPage() {
  return <ChangelogView locale="en" />;
}
