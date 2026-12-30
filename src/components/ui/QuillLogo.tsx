import brand from "@/lib/brand-paths.json";

/** The Nirlo mark: the "n" of the logo with its red dot. Decorative, for small round or square spots. */
export function QuillLogo({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="-85.5 43 840 840" className="text-quill-text" aria-hidden="true">
      <path fill="currentColor" d={brand.n} />
      <path fill="var(--color-quill-accent)" transform={brand.markDotTransform} d={brand.dot} />
    </svg>
  );
}

/** The full Nirlo logo. It carries the name, so no text goes next to it. */
export function NirloWordmark({ height = 24 }: { height?: number }) {
  return (
    <svg
      height={height}
      viewBox={brand.wordmarkViewBox}
      className="w-auto shrink-0 text-quill-text"
      role="img"
      aria-label="Nirlo"
    >
      <path fill="currentColor" d={brand.wordmark} />
      <path fill="var(--color-quill-accent)" d={brand.dot} />
    </svg>
  );
}

/** The whole logo across its column, at the very bottom of a page on a phone. Its dot beats like a control light. Decorative. */
export function NirloSignature() {
  return (
    <svg viewBox={brand.wordmarkViewBox} className="block w-full text-quill-text" aria-hidden="true">
      <path fill="currentColor" d={brand.wordmark} />
      <path fill="var(--color-quill-accent)" className="motion-safe:animate-pulse" d={brand.dot} />
    </svg>
  );
}

/** The top of the logo, very large, cropped by whatever sits under it (home page). Decorative. */
export function NirloBackdrop() {
  return (
    <svg viewBox="60 100 2192 330" className="block w-full text-quill-border" aria-hidden="true">
      <path fill="currentColor" d={brand.wordmark} />
      <path fill="var(--color-quill-accent)" d={brand.dot} />
    </svg>
  );
}
