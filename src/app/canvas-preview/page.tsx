import type { Metadata } from "next";
import { CanvasTab } from "@/components/agent/CanvasTab";

export const metadata: Metadata = { title: "Nirlo", robots: { index: false, follow: false } };

/** The Canvas's "Open in new tab" (see src/lib/builder/canvas-tab.ts). */
export default function CanvasPreviewPage() {
  return <CanvasTab />;
}
