"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useT } from "@/components/LocaleProvider";
import { Button } from "@/components/ui/button";
import {
  BEE_HEIGHT,
  BEE_STILL_FRAME,
  BEE_WIDTH,
  VISIT_FRAMES,
  VISIT_FRAME_MS,
  VISIT_WIDTH,
  beeLayers,
  beeSeason,
  visitLayers,
  type BeeLayers,
  type BeeMood,
  type BeeVisit,
} from "@/lib/mascot/bee-art";
import { NAP_AFTER_MS, startBeeFrames, visitAfterAnswer } from "@/lib/mascot/animation";

const REDUCED_MOTION = "(prefers-reduced-motion: reduce)";
const TYPING_MS = 1_500;
const PET_MS = 1_800;

/** Gone in landscape on a phone. */
const SIZE_CLASS =
  "flex h-[40.5px] w-15 [@media(max-height:500px)]:hidden";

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
  /** The text in the message box: on the home screen the bee looks down at it while it changes. */
  draft: string;
  enabled: boolean;
  /** An empty chat: the bee sits on the box. In a conversation it only shows itself now and then. */
  home: boolean;
  /** Nothing to read or press lies just above the box, on the right. */
  clear: boolean;
}

/** The mascot that sits on the message box. The setting and the date are only known in the browser. */
export function NirloBee({ mood, draft, enabled, home, clear }: NirloBeeProps) {
  const inBrowser = useSyncExternalStore(noSubscription, () => true, () => false);
  if (!inBrowser) return <div aria-hidden="true" className={`ml-auto mr-4 ${SIZE_CLASS}`} />;
  if (!enabled) return null;
  if (!home) return <ChatBee mood={mood} draft={draft} clear={clear} />;
  return (
    <div className="mr-4 flex justify-end">
      <LiveBee mood={mood} draft={draft} />
    </div>
  );
}

/** Over the end of the conversation, and takes no room there: only shown while nothing is to be read under it. */
function ChatBee({ mood, draft, clear }: Pick<NirloBeeProps, "mood" | "draft" | "clear">) {
  const reducedMotion = useReducedMotion();
  const approving = mood === "approval" || mood === "approved";
  const visit = useVisit(mood, clear && draft === "" && !reducedMotion);

  return (
    <div className="pointer-events-none relative [@media(max-height:500px)]:hidden">
      <div className="absolute bottom-0 right-4 overflow-hidden">
        <div
          className={`transition-[translate,visibility] duration-500 motion-reduce:transition-none ${
            mood === "approval" && clear ? "visible translate-y-0" : "invisible translate-y-full"
          }`}
        >
          {/* It leaves with the green door: the picture changes only once it is out of sight. */}
          <LiveBee mood={approving ? mood : "approved"} draft="" awake={mood === "approval" && clear} />
        </div>
      </div>
      {visit && <VisitingBee key={visit} visit={visit} />}
    </div>
  );
}

/** The scene being played, or null. `free` is false while the bee would be in the way: that also ends a scene. */
function useVisit(mood: BeeMood, free: boolean): BeeVisit | null {
  const [visit, setVisit] = useState<BeeVisit | null>(null);
  const history = useRef({ lastAt: 0, answerFrom: 0, visits: 0 });
  const quiet = free && (mood === "done" || mood === "idle");

  useEffect(() => {
    history.current.lastAt = Date.now();
  }, []);

  useEffect(() => {
    if (mood === "working") history.current.answerFrom = Date.now();
  }, [mood]);

  useEffect(() => {
    if (mood !== "done" || !quiet) return;
    // A moment later, so that the answer is seen first.
    const timer = setTimeout(() => {
      const { lastAt, answerFrom, visits } = history.current;
      const now = Date.now();
      const next = visitAfterAnswer({ sinceLastMs: now - lastAt, answerMs: now - answerFrom, visits });
      if (!next || document.hidden) return;
      history.current.lastAt = now;
      if (next !== "team") history.current.visits++;
      setVisit(next);
    }, 700);
    return () => clearTimeout(timer);
  }, [mood, quiet]);

  useEffect(() => {
    if (!quiet) return;
    const timer = setTimeout(() => {
      if (!document.hidden) setVisit("nap");
    }, NAP_AFTER_MS);
    return () => clearTimeout(timer);
  }, [quiet]);

  useEffect(() => {
    if (!visit) return;
    const timer = setTimeout(() => setVisit(null), quiet ? VISIT_FRAMES[visit] * VISIT_FRAME_MS : 0);
    return () => clearTimeout(timer);
  }, [visit, quiet]);

  return quiet ? visit : null;
}

function VisitingBee({ visit }: { visit: BeeVisit }) {
  const [frame, setFrame] = useState(0);
  const [season] = useState(() => beeSeason(new Date()));

  useEffect(() => {
    const timer = setInterval(() => setFrame((current) => current + 1), VISIT_FRAME_MS);
    return () => clearInterval(timer);
  }, []);

  return (
    <div data-testid="nirlo-bee-visit" data-visit={visit} className="absolute bottom-0 right-4 h-[40.5px] w-[150px]">
      <Picture width={VISIT_WIDTH} layers={visitLayers(visit, frame, season)} />
    </div>
  );
}

function Picture({ width, layers }: { width: number; layers: BeeLayers }) {
  return (
    <svg
      viewBox={`0 0 ${width} ${BEE_HEIGHT}`}
      preserveAspectRatio="xMidYMax meet"
      shapeRendering="crispEdges"
      aria-hidden="true"
      className="h-full w-full"
    >
      {layers.map(({ color, d }) => (
        <path key={color} fill={color} d={d} />
      ))}
    </svg>
  );
}

function LiveBee({ mood, draft, awake = true }: { mood: BeeMood; draft: string; awake?: boolean }) {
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
    if (reducedMotion || !awake) return;
    return startBeeFrames(() => setFrame((current) => current + 1));
  }, [shown, reducedMotion, awake]);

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
      <Picture width={BEE_WIDTH} layers={beeLayers(shown, reducedMotion ? BEE_STILL_FRAME : frame, season)} />
    </Button>
  );
}
