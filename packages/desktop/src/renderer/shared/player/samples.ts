/**
 * Where each picture of an MP4 lies in the file, so that one picture can be decoded by itself: from
 * the key picture before it, and no further.
 */
import type { ReadRange } from "../review/whole.ts";
import { boxes, child, moov, runs, view } from "./mp4.ts";

/** Counted in the order they are decoded; a frame is counted in the order they are seen. */
export interface Samples {
  codec: string;
  description: Uint8Array;
  w: number;
  h: number;
  count: number;
  offset: Float64Array;
  size: Uint32Array;
  /** The sample that decoding begins with, for each sample. */
  key: Int32Array;
  /** The frame that a sample is. */
  frame: Int32Array;
  /** The sample that a frame is. */
  sample: Int32Array;
}

const hex = (n: number) => n.toString(16).padStart(2, "0");

/** The samples of its picture; none where it is no H.264 with a whole index. */
export async function samples(read: ReadRange, size: number): Promise<Samples | undefined> {
  const index = await moov(read, size);
  if (!index) return undefined;
  for (const { type, body } of boxes(index)) {
    if (type !== "trak") continue;
    const table = child(body, "mdia", "minf", "stbl");
    const kinds = child(table, "stsd");
    const entry = kinds && boxes(kinds.subarray(8))[0];
    if (!table || !entry || !/^avc[13]$/.test(entry.type)) continue;
    const description = child(entry.body.subarray(78), "avcC");
    const found = description && laid(table);
    if (!description || !found) return undefined;
    return {
      ...found,
      codec: `avc1.${hex(description[1] ?? 0)}${hex(description[2] ?? 0)}${hex(description[3] ?? 0)}`,
      description,
      w: view(entry.body).getUint16(24),
      h: view(entry.body).getUint16(26),
    };
  }
  return undefined;
}

function laid(table: Uint8Array): Omit<Samples, "codec" | "description" | "w" | "h"> | undefined {
  const [sizes, times, chunks] = [child(table, "stsz"), child(table, "stts"), child(table, "stsc")];
  const short = child(table, "stco");
  const starts = short ?? child(table, "co64");
  if (!sizes || !times || !chunks || !starts) return undefined;
  const count = view(sizes).getUint32(8);
  if (count === 0) return undefined;
  const same = view(sizes).getUint32(4);
  const size = Uint32Array.from(
    { length: count },
    (_, i) => same || view(sizes).getUint32(12 + i * 4),
  );

  const offset = new Float64Array(count);
  const runsOf = view(chunks);
  const kinds = runsOf.getUint32(4);
  const total = view(starts).getUint32(4);
  let at = 0;
  for (let run = 0; run < kinds; run++) {
    const first = runsOf.getUint32(8 + run * 12);
    const each = runsOf.getUint32(12 + run * 12);
    const next = run + 1 < kinds ? runsOf.getUint32(8 + (run + 1) * 12) : total + 1;
    for (let chunk = first; chunk < next; chunk++) {
      let place = short
        ? view(starts).getUint32(8 + (chunk - 1) * 4)
        : Number(view(starts).getBigUint64(8 + (chunk - 1) * 8));
      for (let i = 0; i < each && at < count; i++, at++) {
        offset[at] = place;
        place += size[at] ?? 0;
      }
    }
  }
  if (at < count) return undefined;

  const shown = new Float64Array(count);
  const shift = child(table, "ctts");
  spread(runs(times), (i, delta, sum) => {
    if (i < count) shown[i] = sum;
    return sum + delta;
  });
  if (shift) {
    spread(runs(shift), (i, by) => {
      if (i < count) shown[i] = (shown[i] ?? 0) + by;
      return 0;
    });
  }
  const sample = Int32Array.from({ length: count }, (_, i) => i).sort(
    (a, b) => (shown[a] ?? 0) - (shown[b] ?? 0),
  );
  const frame = new Int32Array(count);
  for (const [n, i] of sample.entries()) frame[i] = n;

  // Without a list every sample is a key.
  const list = child(table, "stss");
  const keys = list
    ? Array.from({ length: view(list).getUint32(4) }, (_, i) => view(list).getUint32(8 + i * 4) - 1)
    : Array.from({ length: count }, (_, i) => i);
  const key = new Int32Array(count);
  for (let i = 0, k = 0; i < count; i++) {
    while (k + 1 < keys.length && (keys[k + 1] ?? 0) <= i) k++;
    const own = keys[k] ?? 0;
    // One that is seen before its key leans on the key before that.
    key[i] = (shown[i] ?? 0) < (shown[own] ?? 0) ? (keys[k - 1] ?? 0) : own;
  }
  return { count, offset, size, key, frame, sample };
}

function spread(
  table: readonly [number, number][],
  give: (at: number, value: number, sum: number) => number,
) {
  let at = 0;
  let sum = 0;
  for (const [count, value] of table) {
    for (let i = 0; i < count; i++) sum = give(at++, value, sum);
  }
}
