import { describe, expect, it } from "vitest";
import { buildIco } from "../scripts/brand-svg.mjs";

describe("buildIco", () => {
  it("lists each PNG with its size and the place where its bytes start", () => {
    const images = [
      { size: 16, png: Buffer.from("small") },
      { size: 256, png: Buffer.from("large image") },
    ];
    const ico = buildIco(images);

    expect(ico.readUInt16LE(0)).toBe(0);
    expect(ico.readUInt16LE(2)).toBe(1);
    expect(ico.readUInt16LE(4)).toBe(images.length);

    images.forEach(({ size, png }, i) => {
      const entry = 6 + i * 16;
      expect(ico.readUInt8(entry)).toBe(size === 256 ? 0 : size);
      const length = ico.readUInt32LE(entry + 8);
      const offset = ico.readUInt32LE(entry + 12);
      expect(ico.subarray(offset, offset + length)).toEqual(png);
    });
    expect(ico.length).toBe(6 + images.length * 16 + 5 + 11);
  });
});
