/**
 * How many frames an MP4 or MOV holds, at what rate, and whether it has sound, read from its own
 * index. A video element says none of the three, and a length in seconds includes the sound's tail.
 */
import type { ReadRange } from "../gate-board/whole.ts";
import type { Facts } from "./model.ts";

/** An index larger than this is not read. */
const INDEX_MAX = 32_000_000;

interface Box {
  type: string;
  body: Uint8Array;
}

const view = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);
const name = (b: Uint8Array, at: number) => String.fromCharCode(...b.subarray(at, at + 4));

/** The boxes laid end to end in `b`. */
function boxes(b: Uint8Array): Box[] {
  const found: Box[] = [];
  for (let at = 0; at + 8 <= b.length; ) {
    const length = view(b).getUint32(at);
    if (length < 8 || at + length > b.length) break;
    found.push({ type: name(b, at + 4), body: b.subarray(at + 8, at + length) });
    at += length;
  }
  return found;
}

const child = (b: Uint8Array | undefined, ...path: string[]): Uint8Array | undefined =>
  path.reduce<Uint8Array | undefined>(
    (at, type) => at && boxes(at).find((box) => box.type === type)?.body,
    b,
  );

/** The top-level index, read box header by box header so the picture data is never fetched. */
async function moov(read: ReadRange, size: number): Promise<Uint8Array | undefined> {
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
  let picture: { frames: number; rate: number } | undefined;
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
    // Version 1 keeps 64-bit dates ahead of the timescale.
    const timescale = view(header).getUint32(header[0] === 1 ? 20 : 12);
    let frames = 0;
    let ticks = 0;
    const table = view(times);
    for (let i = 0, at = 8; i < table.getUint32(4) && at + 8 <= times.length; i++, at += 8) {
      frames += table.getUint32(at);
      ticks += table.getUint32(at) * table.getUint32(at + 4);
    }
    // A fragmented file keeps its frames elsewhere and lists none here.
    if (frames && ticks) picture = { frames, rate: (frames * timescale) / ticks };
  }
  return picture && { ...picture, sound };
}
