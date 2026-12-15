/**
 * Generate the Android app icons and splash screens (mobile/android) from the web app's own
 * icons, so the app looks like Quill and not like the Capacitor template.
 *
 * - Legacy and round launcher icons: public/icon-maskable-512.png, resized.
 * - Adaptive icon: the same maskable icon as foreground, on its own background colour.
 * - Splash screens: public/favicon.svg centred on that background.
 *
 * Run from the repository root: node scripts/android-icons.mjs
 */
import sharp from "sharp";
import { readFileSync, writeFileSync } from "fs";
import { join, dirname } from "path";
import { fileURLToPath } from "url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const res = join(root, "mobile/android/app/src/main/res");
const maskable = readFileSync(join(root, "public/icon-maskable-512.png"));
const svg = readFileSync(join(root, "public/favicon.svg"));
// Background of the maskable icon (its corner pixel), used for the adaptive icon and splash.
const BACKGROUND = "#0A0A0F";

const densities = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 };

for (const [density, scale] of Object.entries(densities)) {
  const dir = join(res, `mipmap-${density}`);
  const launcher = Math.round(48 * scale);
  for (const file of ["ic_launcher.png", "ic_launcher_round.png"]) {
    let image = sharp(maskable).resize(launcher, launcher);
    if (file === "ic_launcher_round.png") {
      const r = launcher / 2;
      const mask = Buffer.from(
        `<svg width="${launcher}" height="${launcher}"><circle cx="${r}" cy="${r}" r="${r}"/></svg>`,
      );
      image = image.composite([{ input: mask, blend: "dest-in" }]);
    }
    await image.png().toFile(join(dir, file));
  }
  const foreground = Math.round(108 * scale);
  await sharp(maskable).resize(foreground, foreground).png().toFile(join(dir, "ic_launcher_foreground.png"));
}

writeFileSync(
  join(res, "values/ic_launcher_background.xml"),
  `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">${BACKGROUND}</color>\n</resources>\n`,
);

const splashes = [
  ["drawable", 480, 320],
  ["drawable-land-mdpi", 480, 320],
  ["drawable-land-hdpi", 800, 480],
  ["drawable-land-xhdpi", 1280, 720],
  ["drawable-land-xxhdpi", 1600, 960],
  ["drawable-land-xxxhdpi", 1920, 1280],
  ["drawable-port-mdpi", 320, 480],
  ["drawable-port-hdpi", 480, 800],
  ["drawable-port-xhdpi", 720, 1280],
  ["drawable-port-xxhdpi", 960, 1600],
  ["drawable-port-xxxhdpi", 1280, 1920],
];

for (const [dir, width, height] of splashes) {
  const logo = Math.round(Math.min(width, height) * 0.3);
  const icon = await sharp(svg).resize(logo, logo).png().toBuffer();
  await sharp({ create: { width, height, channels: 4, background: BACKGROUND } })
    .composite([{ input: icon, gravity: "center" }])
    .png()
    .toFile(join(res, dir, "splash.png"));
}

console.log("Android icons and splash screens written to mobile/android/app/src/main/res");
