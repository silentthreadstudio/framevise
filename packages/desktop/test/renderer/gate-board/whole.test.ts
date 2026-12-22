/** A half-written picture or video is not loaded, whatever the browser draws of it. */
import { describe, expect, test } from "bun:test";
import { deflateSync } from "node:zlib";
import { wholeMedia, wholePicture } from "../../../src/renderer/features/gate-board/whole.ts";
import { png } from "./app/png.ts";

const bytes = (...parts: (string | number[] | Uint8Array)[]) =>
  new Uint8Array(Buffer.concat(parts.map((p) => Buffer.from(p as string))));
const u32 = (n: number) => [n >>> 24, (n >> 16) & 255, (n >> 8) & 255, n & 255];
const media = (file: Uint8Array) =>
  wholeMedia(async (from, to) => file.subarray(from, to), file.length);

describe("a picture", () => {
  test("PNG is whole only to its last row", async () => {
    const whole = png(64, 36, [20, 40, 60]);
    expect(await wholePicture(whole)).toBe(true);
    for (const share of [0.3, 0.9]) {
      expect(await wholePicture(whole.subarray(0, Math.floor(whole.length * share)))).toBe(false);
    }
    // Every chunk intact, half the rows.
    const short = png(64, 36, [20, 40, 60], deflateSync(new Uint8Array(18 * 193)));
    expect(await wholePicture(short)).toBe(false);
  });

  test("JPEG, GIF and SVG each have to reach their end", async () => {
    const jpeg = bytes(
      [0xff, 0xd8, 0xff, 0xe0, 0, 4, 0xff, 0xd9, 0xff, 0xda, 0, 4, 1, 2],
      [5, 0xff, 0, 6, 0xff, 0xd9],
    );
    const gif = bytes(
      "GIF89a",
      [1, 0, 1, 0, 0, 0, 0, 0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0],
      [2, 2, 0x44, 1, 0, 0x3b],
    );
    const svg = bytes('<svg xmlns="http://www.w3.org/2000/svg"><rect/></svg>\n');
    for (const whole of [jpeg, gif, svg]) {
      expect(await wholePicture(whole)).toBe(true);
      expect(await wholePicture(whole.subarray(0, whole.length - 3))).toBe(false);
    }
  });
});

describe("a sound or a video", () => {
  const box = (type: string, n: number) => bytes(u32(8 + n), type, new Uint8Array(n));

  test("MP4 boxes add up to the file, with the index and the data", async () => {
    const whole = bytes(box("ftyp", 8), box("moov", 40), box("mdat", 100));
    expect(await media(whole)).toBe(true);
    expect(await media(whole.subarray(0, 120))).toBe(false);
    expect(await media(bytes(box("ftyp", 8), box("mdat", 100)))).toBe(false);
  });

  test("WAV and MP3 are as long as they say", async () => {
    const wav = bytes("RIFF", [40, 0, 0, 0], "WAVE", new Uint8Array(36));
    expect(await media(wav)).toBe(true);
    expect(await media(wav.subarray(0, 30))).toBe(false);
    // Two frames of 128 kbit/s at 44.1 kHz: 417 bytes each.
    const frame = bytes([0xff, 0xfb, 0x90, 0], new Uint8Array(413));
    expect(await media(bytes(frame, frame))).toBe(true);
    expect(await media(bytes(frame, frame.subarray(0, 100)))).toBe(false);
  });

  test("nothing it cannot read passes", async () => {
    expect(await media(new Uint8Array(64))).toBe(false);
  });
});
