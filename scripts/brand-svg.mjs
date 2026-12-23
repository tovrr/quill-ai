/**
 * SVG sources of the Nirlo icons, drawn from src/lib/brand-paths.json.
 * Used by generate-icons.mjs and android-icons.mjs.
 */
import { readFileSync } from "fs";

const brand = JSON.parse(readFileSync(new URL("../src/lib/brand-paths.json", import.meta.url), "utf8"));

export const BACKGROUND = "#0E1015";
const INK = "#F5F3ED";
const RED = "#EF4444";
// Bounds of the "n" with its dot, in font units.
const MARK = { left: 70, top: 57, right: 599, bottom: 870 };

/** The mark centred in a square. `scale`: its height over the side. `radius`: corners, out of 1000. */
export function markSvg({ scale, radius = 0, background = true }) {
  const s = (1000 * scale) / (MARK.bottom - MARK.top);
  const x = (500 - (s * (MARK.left + MARK.right)) / 2).toFixed(1);
  const y = (500 - (s * (MARK.top + MARK.bottom)) / 2).toFixed(1);
  const rect = background ? `<rect width="1000" height="1000" rx="${radius}" fill="${BACKGROUND}"/>` : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 1000">${rect}<g transform="translate(${x} ${y}) scale(${s.toFixed(4)})"><path fill="${INK}" d="${brand.n}"/><path fill="${RED}" transform="${brand.markDotTransform}" d="${brand.dot}"/></g></svg>\n`;
}

export function wordmarkSvg() {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${brand.wordmarkViewBox}"><path fill="${INK}" d="${brand.wordmark}"/><path fill="${RED}" d="${brand.dot}"/></svg>\n`;
}

/** Wraps PNG buffers ([{ size, png }]) in an .ico file. */
export function buildIco(images) {
  const header = Buffer.alloc(6 + images.length * 16);
  header.writeUInt16LE(1, 2); // type: icon
  header.writeUInt16LE(images.length, 4);
  let offset = header.length;
  images.forEach(({ size, png }, i) => {
    const entry = 6 + i * 16;
    header.writeUInt8(size % 256, entry); // 0 means 256
    header.writeUInt8(size % 256, entry + 1);
    header.writeUInt16LE(1, entry + 4); // planes
    header.writeUInt16LE(32, entry + 6); // bits per pixel
    header.writeUInt32LE(png.length, entry + 8);
    header.writeUInt32LE(offset, entry + 12);
    offset += png.length;
  });
  return Buffer.concat([header, ...images.map(({ png }) => png)]);
}
