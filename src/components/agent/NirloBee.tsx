"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { useT } from "@/components/LocaleProvider";
import { Button } from "@/components/ui/button";
import {
  BEE_FRAME_MS,
  BEE_HEIGHT,
  BEE_STILL_FRAME,
  BEE_WIDTH,
  beeLayers,
  beeSeason,
  type BeeMood,
} from "@/lib/mascot/bee-art";

const REDUCED_MOTION = "(prefers-reduced-motion: reduce)";
/** The bee settles after this long with nothing to do, so an open tab does not keep the device busy. */
const REST_AFTER_MS = 20_000;
const TYPING_MS = 1_500;
const PET_MS = 1_800;

/** A whole number of screen pixels per drawn pixel, smaller where height is short; gone in landscape on a phone. */
const SIZE_CLASS =
  "h-[54px] w-32 md:[@media(min-height:800px)]:h-[81px] md:[@media(min-height:800px)]:w-48 [@media(max-height:500px)]:hidden";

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
    const startedAt = Date.now();
    const timer = setInterval(() => {
      if (document.hidden) return;
      if (shown === "idle" && Date.now() - startedAt > REST_AFTER_MS) clearInterval(timer);
      else setFrame((current) => current + 1);
    }, BEE_FRAME_MS);
    return () => clearInterval(timer);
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
      className={`ml-4 rounded-md p-0 hover:bg-transparent ${SIZE_CLASS}`}
    >
      <svg
        viewBox={`0 0 ${BEE_WIDTH} ${BEE_HEIGHT}`}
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
