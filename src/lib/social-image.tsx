import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";
import brand from "@/lib/brand-paths.json";

export const socialImageSize = { width: 1200, height: 630 };

/**
 * The image shown when a nirlo.app link is shared (Open Graph and Twitter use the same one).
 * The title is in Inter, not Sora: Sora's "l" reads as a "1" ("Contro1") in a small preview.
 */
export async function socialImage() {
  const fonts = join(process.cwd(), "src/assets/fonts");
  const [regular, semiBold] = await Promise.all([
    readFile(join(fonts, "inter-latin-400-normal.woff")),
    readFile(join(fonts, "inter-latin-600-normal.woff")),
  ]);

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding: "60px 72px 56px",
          background: "#0e1015",
          color: "#f5f3ed",
          fontFamily: "Inter",
        }}
      >
        <svg width="640" height="236.5" viewBox={brand.wordmarkViewBox} style={{ marginLeft: -3 }}>
          <path fill="#f5f3ed" d={brand.wordmark} />
          <path fill="#ef4444" d={brand.dot} />
        </svg>
        <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              fontWeight: 600,
              fontSize: 60,
              lineHeight: 1.08,
              letterSpacing: -1.8,
            }}
          >
            <span>Secure Control Center</span>
            <span>for AI Agents</span>
          </div>
          <div style={{ display: "flex", fontSize: 26, color: "#b4b4bc" }}>
            Cloud and local models, with usage policies, routing, identity and cost control.
          </div>
        </div>
      </div>
    ),
    {
      ...socialImageSize,
      fonts: [
        { name: "Inter", data: regular, weight: 400, style: "normal" },
        { name: "Inter", data: semiBold, weight: 600, style: "normal" },
      ],
    },
  );
}
