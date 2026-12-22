import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { socialImage, socialImageSize } from "@/lib/social-image";

describe("share image", () => {
  it("renders a 1200x630 PNG with its own fonts", async () => {
    const response = await socialImage();
    expect(response.headers.get("content-type")).toBe("image/png");

    const png = Buffer.from(await response.arrayBuffer());
    const { format, width, height } = await sharp(png).metadata();
    expect({ format, width, height }).toEqual({ format: "png", ...socialImageSize });

    // The title area holds light text: an empty image has been shipped before.
    const title = await sharp(png).extract({ left: 60, top: 390, width: 700, height: 140 }).greyscale().stats();
    expect(title.channels[0].max).toBeGreaterThan(200);
  }, 20_000); // Rendering takes over 5 s on a busy machine.
});
