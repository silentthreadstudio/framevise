import { expect, test } from "bun:test";
import { samples } from "../../../src/renderer/shared/player/samples.ts";

const u32 = (...all: number[]) =>
  all.flatMap((n) => [n >>> 24, (n >> 16) & 255, (n >> 8) & 255, n & 255]);
const box = (type: string, ...body: number[][]) => {
  const inside = body.flat();
  return [...u32(inside.length + 8), ...[...type].map((c) => c.charCodeAt(0)), ...inside];
};
const table = (type: string, ...rows: number[]) => box(type, u32(0, ...rows));

/** Six pictures in two chunks with a sound's bytes between them, two of them keys. */
function film(kind = "avc1") {
  const entry = new Array(78).fill(0);
  [entry[24], entry[25], entry[26], entry[27]] = [4, 56, 7, 128];
  const stbl = box(
    "stbl",
    box("stsd", u32(0, 1), box(kind, entry, box("avcC", [1, 100, 0, 42, 255]))),
    table("stts", 1, 6, 10),
    // Seen in the order 0 2 1, 3 5 4.
    table("ctts", 6, 1, 0, 1, 10, 1, -10, 1, 0, 1, 10, 1, -10),
    table("stsz", 0, 6, 9, 2, 3, 8, 1, 1),
    table("stsc", 2, 1, 4, 1, 2, 2, 1),
    table("stco", 2, 1000, 2000),
    table("stss", 2, 1, 4),
  );
  const moov = box("moov", box("trak", box("mdia", box("minf", stbl))));
  const bytes = new Uint8Array([...box("ftyp", u32(0)), ...moov]);
  return samples(async (from, to) => bytes.subarray(from, to), bytes.length);
}

test("where each picture lies, what it leans on, and when it is seen", async () => {
  const found = await film();
  expect(found).toMatchObject({ codec: "avc1.64002a", w: 1080, h: 1920, count: 6 });
  expect([...(found?.offset ?? [])]).toEqual([1000, 1009, 1011, 1014, 2000, 2001]);
  expect([...(found?.sample ?? [])]).toEqual([0, 2, 1, 3, 5, 4]);
  expect([...(found?.frame ?? [])]).toEqual([0, 2, 1, 3, 5, 4]);
  expect([...(found?.key ?? [])]).toEqual([0, 0, 0, 3, 3, 3]);
});

test("another kind of picture is left to the player", async () => {
  expect(await film("vp09")).toBeUndefined();
});
