/**
 * Generate the web icons (public/ and src/app/favicon.ico) from src/lib/brand-paths.json.
 * Run from anywhere: node scripts/generate-icons.mjs
 * Then run android-icons.mjs and desktop-icons.mjs, which start from these files.
 */
import sharp from "sharp";
import { writeFileSync } from "fs";
import { fileURLToPath } from "url";
import { dirname, join } from "path";
import { buildIco, markSvg } from "./brand-svg.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const render = (svg, size) => sharp(Buffer.from(svg), { density: 200 }).resize(size, size).ensureAlpha().png().toBuffer();

// The browser tab is tiny, so the mark fills more of it.
const favicon = markSvg({ scale: 0.78, radius: 190 });
writeFileSync(join(root, "public/favicon.svg"), favicon);
const ico = await Promise.all([16, 32, 48, 256].map(async (size) => ({ size, png: await render(favicon, size) })));
writeFileSync(join(root, "src/app/favicon.ico"), buildIco(ico));

const icon = markSvg({ scale: 0.68, radius: 190 });
// iOS rounds the corners itself; Android crops up to the central 80 % circle.
const apple = markSvg({ scale: 0.62 });
const maskable = markSvg({ scale: 0.46 });

for (const [svg, size, file] of [
  [icon, 192, "icon-192.png"],
  [icon, 512, "icon-512.png"],
  [apple, 180, "apple-touch-icon.png"],
  [maskable, 192, "icon-maskable-192.png"],
  [maskable, 512, "icon-maskable-512.png"],
]) {
  writeFileSync(join(root, "public", file), await render(svg, size));
  console.log(`✓ Generated ${file} (${size}x${size})`);
}
