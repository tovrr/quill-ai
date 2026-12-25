"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { useT } from "@/components/LocaleProvider";
import { Button } from "@/components/ui/button";
import {
  BEE_HEIGHT,
  BEE_STILL_FRAME,
  BEE_WIDTH,
  beeLayers,
  beeSeason,
  type BeeMood,
} from "@/lib/mascot/bee-art";
import { startBeeFrames } from "@/lib/mascot/animation";

const REDUCED_MOTION = "(prefers-reduced-motion: reduce)";
const TYPING_MS = 1_500;
const PET_MS = 1_800;

/** On the right, above Send. Small on a phone, larger where there is height for it; gone in landscape on a phone. */
const SIZE_CLASS =
  "ml-auto mr-4 flex h-[40.5px] w-24 md:h-[54px] md:w-32 md:[@media(min-height:800px)]:h-[81px] md:[@media(min-height:800px)]:w-48 [@media(max-height:500px)]:hidden";

function subscribeToReducedMotion(onChange: () => void) {
  const media = window.matchMedia(REDUCED_MOTION);
  media.addEventListener("change", onChange);
  return () => media.removeEventListener("change", onChange);
}

export function useReducedMotion(): boolean {
  return useSyncExternalStore(
    subscribeToReducedMotion,
    () => window.matchMedia(REDUCED_MOTION).matches,
    () => true,
  );
}

const noSubscription = () => () => {};

interface NirloBeeProps {
  mood: Exclude<BeeMood, "typing" | "pet">;
  /** The text in the message box: the bee comes down to read while it changes. */
  draft: string;
  enabled: boolean;
}

/** The mascot that sits on the message box. The setting and the date are only known in the browser. */
export function NirloBee({ mood, draft, enabled }: NirloBeeProps) {
  const inBrowser = useSyncExternalStore(noSubscription, () => true, () => false);
  if (!inBrowser) return <div aria-hidden="true" className={SIZE_CLASS} />;
  return enabled ? <LiveBee mood={mood} draft={draft} /> : null;
}

function LiveBee({ mood, draft }: Omit<NirloBeeProps, "enabled">) {
  const t = useT();
  const reducedMotion = useReducedMotion();
  const [frame, setFrame] = useState(BEE_STILL_FRAME);
  const [petCount, setPetCount] = useState(0);
  const [petted, setPetted] = useState(false);
  const [readDraft, setReadDraft] = useState(draft);
  const [season] = useState(() => beeSeason(new Date()));

  const typing = draft !== readDraft && draft !== "";
  const shown: BeeMood = mood !== "idle" ? mood : petted ? "pet" : typing ? "typing" : "idle";

  useEffect(() => {
    const timer = setTimeout(() => setReadDraft(draft), TYPING_MS);
    return () => clearTimeout(timer);
  }, [draft]);

  useEffect(() => {
    if (petCount === 0) return;
    const timer = setTimeout(() => setPetted(false), PET_MS);
    return () => clearTimeout(timer);
  }, [petCount]);

  useEffect(() => {
    if (reducedMotion) return;
    return startBeeFrames(shown, () => setFrame((current) => current + 1));
  }, [shown, reducedMotion]);

  return (
    <Button
      type="button"
      variant="ghost"
      data-testid="nirlo-bee"
      data-mood={shown}
      aria-label={t("Pet the Nirlo bee")}
      onClick={() => {
        setPetted(true);
        setPetCount((count) => count + 1);
      }}
      className={`rounded-md p-0 hover:bg-transparent ${SIZE_CLASS}`}
    >
      <svg
        viewBox={`0 0 ${BEE_WIDTH} ${BEE_HEIGHT}`}
        preserveAspectRatio="xMidYMax meet"
        shapeRendering="crispEdges"
        aria-hidden="true"
        className="h-full w-full"
      >
        {beeLayers(shown, reducedMotion ? BEE_STILL_FRAME : frame, season).map(({ color, d }) => (
          <path key={color} fill={color} d={d} />
        ))}
      </svg>
    </Button>
  );
}
