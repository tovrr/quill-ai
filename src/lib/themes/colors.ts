const channels = (hex: string) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));

function luminance(hex: string): number {
  const [r, g, b] = channels(hex).map((value) => {
    const part = value / 255;
    return part <= 0.03928 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a: string, b: string): number {
  const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y);
  return (high + 0.05) / (low + 0.05);
}

export function mix(from: string, to: string, share: number): string {
  const end = channels(to);
  return `#${channels(from).map((value, at) => Math.round(value + (end[at] - value) * share).toString(16).padStart(2, "0")).join("")}`;
}

/** White or near black, for a text on `background`. */
export function textOn(background: string): string {
  return contrast(background, "#ffffff") >= 4.6 ? "#ffffff" : "#111111";
}

/** `color`, made lighter or darker until a text in it can be read on `background`. */
export function readableOn(color: string, background: string): string {
  const end = luminance(background) > 0.3 ? "#000000" : "#ffffff";
  for (let share = 0; share < 1; share += 0.05) {
    const mixed = mix(color, end, share);
    if (contrast(mixed, background) >= 4.7) return mixed;
  }
  return end;
}
