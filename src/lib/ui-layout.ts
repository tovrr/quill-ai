"use client";

import { useSyncExternalStore } from "react";

// Layout choices of the desktop screens, kept in this browser: the sidebar and the width of the Canvas.

const SIDEBAR_KEY = "nirlo-sidebar-hidden";
const CANVAS_WIDTH_KEY = "nirlo-canvas-width";

export const CANVAS_WIDTH = { min: 30, max: 65, default: 48, step: 2 } as const;

const listeners = new Set<() => void>();
// Also used on its own when storage is blocked: the choice then lasts until the page is left.
const values = new Map<string, string | null>();

function read(key: string): string | null {
  const known = values.get(key);
  if (known !== undefined) return known;
  let stored: string | null = null;
  try {
    stored = localStorage.getItem(key);
  } catch {
    // blocked storage
  }
  values.set(key, stored);
  return stored;
}

function write(key: string, value: string) {
  values.set(key, value);
  try {
    localStorage.setItem(key, value);
  } catch {
    // blocked storage
  }
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function isSidebarHidden(): boolean {
  return read(SIDEBAR_KEY) === "1";
}

export function setSidebarHidden(hidden: boolean) {
  write(SIDEBAR_KEY, hidden ? "1" : "0");
}

export function useSidebarHidden(): [boolean, (hidden: boolean) => void] {
  return [useSyncExternalStore(subscribe, isSidebarHidden, () => false), setSidebarHidden];
}

/** The Canvas width as a percentage of the chat area, kept wide enough for both sides. */
export function clampCanvasWidth(percent: number): number {
  if (!Number.isFinite(percent)) return CANVAS_WIDTH.default;
  return Math.round(Math.min(CANVAS_WIDTH.max, Math.max(CANVAS_WIDTH.min, percent)));
}

export function useCanvasWidth(): [number, (percent: number) => void] {
  const width = useSyncExternalStore(
    subscribe,
    () => clampCanvasWidth(Number(read(CANVAS_WIDTH_KEY) ?? CANVAS_WIDTH.default)),
    () => CANVAS_WIDTH.default,
  );
  return [width, (percent) => write(CANVAS_WIDTH_KEY, String(clampCanvasWidth(percent)))];
}
