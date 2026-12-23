/**
 * Generate Tauri desktop app icons from the existing favicon.svg
 * Run: node scripts/desktop-icons.mjs
 * Requires: npm install sharp (already a devDependency)
 */
import sharp from "sharp";
import { readFileSync, mkdirSync, writeFileSync } from "fs";
import { fileURLToPath } from "url";
import { dirname, join } from "path";
import { buildIco } from "./brand-svg.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const svgBuffer = readFileSync(join(__dirname, "../public/favicon.svg"));
const outDir = join(__dirname, "../desktop/src-tauri/icons");

mkdirSync(outDir, { recursive: true });

const pngIcons = [
  { size: 32, file: "32x32.png" },
  { size: 128, file: "128x128.png" },
  { size: 256, file: "128x128@2x.png" },
  { size: 256, file: "icon.png" },
  { size: 512, file: "icon@2x.png" },
];

for (const { size, file } of pngIcons) {
  await sharp(svgBuffer)
    .resize(size, size)
    .png()
    .toFile(join(outDir, file));
  console.log(`✓ ${file} (${size}x${size})`);
}

// .ico for Windows
const png = (size) => sharp(svgBuffer).resize(size, size).ensureAlpha().png().toBuffer();
const ico = await Promise.all([16, 32, 48, 256].map(async (size) => ({ size, png: await png(size) })));
writeFileSync(join(outDir, "icon.ico"), buildIco(ico));
console.log("✓ icon.ico (16, 32, 48, 256)");

// .icns for macOS: a header, then one PNG per size (type, length, data)
const chunks = [];
for (const [type, size] of [["ic07", 128], ["ic08", 256], ["ic09", 512], ["ic10", 1024]]) {
  const data = await png(size);
  const head = Buffer.alloc(8);
  head.write(type, 0, "ascii");
  head.writeUInt32BE(data.length + 8, 4);
  chunks.push(head, data);
}
const body = Buffer.concat(chunks);
const icnsHead = Buffer.alloc(8);
icnsHead.write("icns", 0, "ascii");
icnsHead.writeUInt32BE(body.length + 8, 4);
writeFileSync(join(outDir, "icon.icns"), Buffer.concat([icnsHead, body]));
console.log("✓ icon.icns (128, 256, 512, 1024)");

writeFileSync(join(outDir, "icon-1024.png"), await png(1024));
console.log("✓ icon-1024.png");
