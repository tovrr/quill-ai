"use client";

import { CpuChipIcon } from "@heroicons/react/24/outline";
import { ComingSoonPage } from "@/components/layout/ComingSoonPage";
import { useT } from "@/components/LocaleProvider";

/**
 * Installing a skill never changed a chat or an agent, so the page offers none until skills work.
 * The rows already saved in `user_skill` stay; `/api/skills` lists and removes them, and adds none
 * (src/lib/extensions/availability.ts).
 */
export default function SkillsPage() {
  const t = useT();
  return (
    <ComingSoonPage
      title={t("Skills")}
      icon={CpuChipIcon}
      heading={t("Skills are coming soon")}
      text={t("You will write a rule once, then choose which agents follow it.")}
    />
  );
}
