"use client";

import { useEffect, useRef, useState } from "react";
import { useReducedMotion } from "@/components/agent/NirloBee";
import { startSnow } from "@/lib/mascot/animation";
import { beeSeason } from "@/lib/mascot/bee-art";

/** Pixel snow behind the message box of an empty chat, at the end of the year only. Never over an answer. */
export function PixelSnow() {
  const [festive] = useState(() => beeSeason(new Date()) !== "none");
  const reducedMotion = useReducedMotion();
  return festive && !reducedMotion ? <SnowCanvas /> : null;
}

function SnowCanvas() {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => (canvasRef.current ? startSnow(canvasRef.current) : undefined), []);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      data-testid="pixel-snow"
      className="pointer-events-none absolute inset-0 h-full w-full"
    />
  );
}
