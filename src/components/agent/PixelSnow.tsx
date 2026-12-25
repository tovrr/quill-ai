"use client";

import { useEffect, useRef, useState } from "react";
import { useReducedMotion } from "@/components/agent/NirloBee";
import { beeSeason } from "@/lib/mascot/bee-art";

const FRAME_MS = 60;
/** It snows for a minute, then the last flakes land and nothing runs any more. */
const SNOW_MS = 60_000;
const FLAKE_COLOR = "#a9c4e4";

interface Flake {
  x: number;
  y: number;
  size: number;
  speed: number;
}

/** Pixel snow behind the message box of an empty chat, at the end of the year only. Never over an answer. */
export function PixelSnow() {
  const [festive] = useState(() => beeSeason(new Date()) !== "none");
  const reducedMotion = useReducedMotion();
  return festive && !reducedMotion ? <SnowCanvas /> : null;
}

function SnowCanvas() {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context) return;

    const newFlake = (y: number): Flake => ({
      x: Math.random() * canvas.width,
      y,
      size: Math.random() < 0.3 ? 4 : 3,
      speed: 1 + Math.random() * 1.5,
    });
    let flakes: Flake[] = [];
    // Setting the size also clears the canvas.
    const resize = () => {
      canvas.width = canvas.clientWidth;
      canvas.height = canvas.clientHeight;
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(canvas);
    flakes = Array.from({ length: Math.min(60, Math.round(canvas.width / 16)) }, () =>
      newFlake(-Math.random() * canvas.height),
    );

    const startedAt = Date.now();
    const timer = setInterval(() => {
      if (document.hidden) return;
      const snowing = Date.now() - startedAt < SNOW_MS;
      context.clearRect(0, 0, canvas.width, canvas.height);
      context.fillStyle = FLAKE_COLOR;
      flakes = flakes.flatMap((flake) => {
        const y = flake.y + flake.speed;
        if (y > canvas.height) return snowing ? [newFlake(-flake.size)] : [];
        const x = flake.x + Math.sin(y / 40) * 0.4;
        context.fillRect(Math.round(x), Math.round(y), flake.size, flake.size);
        return [{ ...flake, x, y }];
      });
      if (flakes.length === 0) clearInterval(timer);
    }, FRAME_MS);
    return () => {
      clearInterval(timer);
      observer.disconnect();
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      data-testid="pixel-snow"
      className="pointer-events-none absolute inset-0 h-full w-full"
    />
  );
}
