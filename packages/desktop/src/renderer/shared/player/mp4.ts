/**
 * How many frames an MP4 or MOV holds, at what rate, and whether it has sound, read from its own
 * index. A video element says none of the three, and a length in seconds includes the sound's tail.
 */
import type { ReadRange } from "../review/whole.ts";

/** What a video's own index says of it. */
export interface Facts {
  frames: number;
  /** Frames a second. */
  rate: number;
  sound: boolean;
  /** Its first frame is at zero and no edit list cuts it: frame n is at n / rate. */
  exact: boolean;
  /** Its frames do not all last the same. */
  variable: boolean;
}

/** An index larger than this is not read. */
const INDEX_MAX = 32_000_000;

interface Box {
  type: string;
  body: Uint8Array;
}

export const view = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);
const name = (b: Uint8Array, at: number) => String.fromCharCode(...b.subarray(at, at + 4));

/** The boxes laid end to end in `b`. */
export function boxes(b: Uint8Array): Box[] {
  const found: Box[] = [];
  for (let at = 0; at + 8 <= b.length; ) {
    const length = view(b).getUint32(at);
    if (length < 8 || at + length > b.length) break;
    found.push({ type: name(b, at + 4), body: b.subarray(at + 8, at + length) });
    at += length;
  }
  return found;
}

export const child = (b: Uint8Array | undefined, ...path: string[]): Uint8Array | undefined =>
  path.reduce<Uint8Array | undefined>(
    (at, type) => at && boxes(at).find((box) => box.type === type)?.body,
    b,
  );

/** `mvhd` and `mdhd`: version 1 keeps 64-bit dates ahead of the timescale. */
const timescaleOf = (header: Uint8Array) => view(header).getUint32(header[0] === 1 ? 20 : 12);

/** A table of runs: how many frames, and the number they share. A shift may be negative. */
export function runs(box: Uint8Array): [number, number][] {
  const table = view(box);
  const found: [number, number][] = [];
  for (let i = 0, at = 8; i < table.getUint32(4) && at + 8 <= box.length; i++, at += 8) {
    found.push([table.getUint32(at), table.getInt32(at + 4)]);
  }
  return found;
}

/** When the earliest frame is presented and the latest one ends, in the track's own time. */
function shown(lasts: [number, number][], shifts: [number, number][]) {
  let decoded = 0;
  let first = Number.POSITIVE_INFINITY;
  let end = Number.NEGATIVE_INFINITY;
  let run = 0;
  let used = 0;
  for (const [count, delta] of lasts) {
    for (let i = 0; i < count; i++) {
      while (run < shifts.length && used >= (shifts[run]?.[0] ?? 0)) {
        run++;
        used = 0;
      }
      const at = decoded + (shifts[run]?.[1] ?? 0);
      used++;
      first = Math.min(first, at);
      end = Math.max(end, at + delta);
      decoded += delta;
    }
  }
  return { first, end };
}

/**
 * Whether the picture is presented from zero and whole. With no edit list the first frame must be at
 * zero; with one, it must be a single edit that starts on the first frame and reaches the last.
 */
function startsAtZero(
  list: Uint8Array | undefined,
  first: number,
  end: number,
  slack: number,
  /** Movie ticks to one tick of the track. */
  scale: number,
): boolean {
  if (!list) return Math.abs(first) < slack;
  const table = view(list);
  const count = table.getUint32(4);
  if (count === 0) return Math.abs(first) < slack;
  const long = list[0] === 1;
  if (count !== 1 || list.length < 8 + (long ? 20 : 12) || !scale) return false;
  const length = long ? Number(table.getBigUint64(8)) : table.getUint32(8);
  // -1 is an empty edit: a wait before the picture starts.
  const from = long ? Number(table.getBigInt64(16)) : table.getInt32(12);
  const speed = table.getInt16(long ? 24 : 16);
  return (
    from >= 0 &&
    speed === 1 &&
    Math.abs(from - first) < slack &&
    length / scale > end - from - slack
  );
}

/** The top-level index, read box header by box header so the picture data is never fetched. */
export async function moov(read: ReadRange, size: number): Promise<Uint8Array | undefined> {
  for (let at = 0; at + 8 <= size; ) {
    const head = await read(at, Math.min(at + 16, size));
    let length = view(head).getUint32(0);
    let header = 8;
    if (length === 1 && head.length >= 16) {
      length = Number(view(head).getBigUint64(8));
      header = 16;
    }
    if (length < header || at + length > size) return undefined;
    if (name(head, 4) === "moov") {
      return length > INDEX_MAX ? undefined : read(at + header, at + length);
    }
    at += length;
  }
  return undefined;
}

export async function probe(read: ReadRange, size: number): Promise<Facts | undefined> {
  const index = await moov(read, size);
  if (!index) return undefined;
  const movie = child(index, "mvhd");
  const movieScale = movie ? timescaleOf(movie) : 0;
  let picture: Omit<Facts, "sound"> | undefined;
  let sound = false;
  for (const { type, body } of boxes(index)) {
    if (type !== "trak") continue;
    const media = child(body, "mdia");
    const handler = child(media, "hdlr");
    const kind = handler && name(handler, 8);
    if (kind === "soun") sound = true;
    if (kind !== "vide" || picture) continue;
    const header = child(media, "mdhd");
    const times = child(media, "minf", "stbl", "stts");
    if (!header || !times) continue;
    const timescale = timescaleOf(header);
    const lasts = runs(times);
    let frames = 0;
    let ticks = 0;
    for (const [count, delta] of lasts) {
      frames += count;
      ticks += count * delta;
    }
    // A fragmented file keeps its frames elsewhere and lists none here.
    if (!frames || !ticks) continue;
    const shift = child(media, "minf", "stbl", "ctts");
    const { first, end } = shown(lasts, shift ? runs(shift) : []);
    const list = child(body, "edts", "elst");
    // The last frame of a file is often given a length of its own.
    const steady = lasts.at(-1)?.[0] === 1 ? lasts.slice(0, -1) : lasts;
    picture = {
      frames,
      rate: (frames * timescale) / ticks,
      exact: startsAtZero(list, first, end, ticks / frames / 2, movieScale / timescale),
      variable: new Set(steady.map(([, delta]) => delta)).size > 1,
    };
  }
  return picture && { ...picture, sound };
}
