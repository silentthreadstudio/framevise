/**
 * Whether a picture, a sound or a video is all there. A browser shows the top of a half-written
 * picture and calls it loaded, so each container is walked to its end.
 */

/** Whole; provably short of what it says it holds; or not something that can be checked here. */
export type Wholeness = "whole" | "short" | "unchecked";

const text = (b: Uint8Array, at: number, n: number) =>
  String.fromCharCode(...b.subarray(at, at + n));
const view = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);

const CHANNELS: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };

/** Every chunk to IEND, and pixel data that inflates to every row. */
async function png(b: Uint8Array): Promise<Wholeness> {
  const data = view(b);
  const pixels: Uint8Array[] = [];
  let needed = 0;
  for (let at = 8; at + 12 <= b.length; ) {
    const length = data.getUint32(at);
    const type = text(b, at + 4, 4);
    if (at + 12 + length > b.length) return "short";
    if (type === "IHDR") {
      const bits = (b[at + 16] ?? 0) * (CHANNELS[b[at + 17] ?? 0] ?? 0);
      const row = 1 + Math.ceil((data.getUint32(at + 8) * bits) / 8);
      // Interlaced rows come in passes; there the zlib stream ending well has to do.
      if (bits) needed = b[at + 20] ? 1 : data.getUint32(at + 12) * row;
    }
    if (type === "IDAT") pixels.push(b.subarray(at + 8, at + 8 + length));
    if (type === "IEND") {
      if (!needed) return "unchecked";
      return (await inflated(pixels)) >= needed ? "whole" : "short";
    }
    at += 12 + length;
  }
  return "short";
}

async function inflated(parts: Uint8Array[]): Promise<number> {
  const stream = new Blob(parts as BlobPart[])
    .stream()
    .pipeThrough(new DecompressionStream("deflate"));
  let total = 0;
  try {
    for await (const chunk of stream as unknown as AsyncIterable<Uint8Array>) total += chunk.length;
  } catch {
    return -1;
  }
  return total;
}

/** Segment by segment, through the scans, to the end marker. */
function jpeg(b: Uint8Array): Wholeness {
  let at = 2;
  while (at + 1 < b.length) {
    if (b[at] !== 0xff) return "unchecked";
    const marker = b[at + 1] ?? 0;
    if (marker === 0xd9) return "whole";
    if (marker === 0xff) at += 1;
    else if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) at += 2;
    else {
      at += 2 + (((b[at + 2] ?? 0) << 8) | (b[at + 3] ?? 0));
      if (marker !== 0xda) continue;
      while (at + 1 < b.length) {
        const next = b[at + 1] ?? 0;
        if (b[at] === 0xff && next !== 0 && !(next >= 0xd0 && next <= 0xd7)) break;
        at += 1;
      }
    }
  }
  return "short";
}

/** Block by block to the trailer. */
function gif(b: Uint8Array): Wholeness {
  const table = (flags: number) => (flags & 0x80 ? 3 * 2 ** ((flags & 7) + 1) : 0);
  let at = 13 + table(b[10] ?? 0);
  const skip = () => {
    while (at < b.length && b[at]) at += (b[at] ?? 0) + 1;
    at += 1;
  };
  while (at < b.length) {
    const kind = b[at];
    if (kind === 0x3b) return "whole";
    if (kind === 0x21) at += 2;
    else if (kind === 0x2c) at += 11 + table(b[at + 9] ?? 0);
    else return "unchecked";
    skip();
  }
  return "short";
}

/** WAV and WebP. A writer that could not go back states no length (0 or all ones). */
function riff(head: Uint8Array, size: number): Wholeness {
  if (head.length < 12) return "short";
  const length = view(head).getUint32(4, true);
  if (length === 0xffffffff || length < 4) return "unchecked";
  return length + 8 > size ? "short" : "whole";
}

function bmp(b: Uint8Array): Wholeness {
  if (b.length < 6) return "short";
  const length = view(b).getUint32(2, true);
  if (length > b.length) return "short";
  return length === b.length ? "whole" : "unchecked";
}

/** An SVG ends where its outer element closes; only comments may follow. */
function svg(source: string): Wholeness {
  const all = source.match(/<svg(?=[\s/>])[^>]*>?/g);
  if (!all) return "unchecked";
  const opened = all.filter((tag) => !tag.endsWith("/>")).length;
  if (opened > (source.match(/<\/svg\s*>/g)?.length ?? 0)) return "short";
  const ends = /(<\/svg\s*>|<svg[^>]*\/>)\s*(<!--[\s\S]*?-->\s*)*$/.test(source);
  return ends ? "whole" : "unchecked";
}

export async function wholePicture(b: Uint8Array): Promise<Wholeness> {
  if (b.length === 0) return "short";
  if (b[0] === 0x89 && text(b, 1, 3) === "PNG") return png(b);
  if (b[0] === 0xff && b[1] === 0xd8) return jpeg(b);
  if (text(b, 0, 4) === "GIF8") return gif(b);
  if (text(b, 0, 4) === "RIFF") return riff(b, b.length);
  if (text(b, 0, 2) === "BM") return bmp(b);
  return svg(new TextDecoder().decode(b));
}

/** Reads bytes `from` up to `to` of the file. */
export type ReadRange = (from: number, to: number) => Promise<Uint8Array>;

const BOXES = new Set([
  ...["ftyp", "moov", "mdat", "moof", "mfra", "free", "skip", "wide"],
  ...["udta", "meta", "styp", "sidx", "uuid"],
]);

/** MP4, M4A and MOV: the boxes add up to the file, and the index and the data are both there. */
async function boxes(read: ReadRange, size: number): Promise<Wholeness> {
  const found = new Set<string>();
  let index: [number, number] | undefined;
  const both = () => found.has("moov") && found.has("mdat");
  let at = 0;
  while (at + 8 <= size) {
    const head = await read(at, Math.min(at + 16, size));
    let length = view(head).getUint32(0);
    if (length === 1 && head.length >= 16) length = Number(view(head).getBigUint64(8));
    const type = text(head, 4, 4);
    // A box that runs "to the end" states no length, and other bytes may follow the last box.
    if (length < 8 || (at + length > size && both() && !BOXES.has(type))) break;
    if (at + length > size) return "short";
    found.add(type);
    if (type === "moov") index = [at, at + length];
    at += length;
  }
  if (!both()) return "short";
  if (at === size) return "whole";
  if (size - at >= 16 || !index) return "unchecked";
  // A fragmented file goes on box after box, so part of a box header at its end is a cut.
  const tail = await read(at, size);
  const complete = tail.length >= 8 && view(tail).getUint32(0) !== 1;
  const type = text(tail, 4, 4);
  if (complete || ![...BOXES].some((box) => box.startsWith(type))) return "unchecked";
  const fragmented = found.has("moof") || (await holds(read, index, "mvex"));
  return fragmented ? "short" : "unchecked";
}

async function holds(read: ReadRange, [from, to]: [number, number], box: string): Promise<boolean> {
  const bytes = await read(from, to);
  return new TextDecoder("latin1").decode(bytes).includes(box);
}

/** WebM: the segment's stated length fits. A stream that states none cannot be checked. */
async function webm(read: ReadRange, size: number): Promise<Wholeness> {
  const number = async (at: number, keepMarker: boolean) => {
    if (at >= size) return "short" as const;
    const b = await read(at, Math.min(at + 8, size));
    const length = Math.clz32(b[0] ?? 0) - 23;
    if (length < 1 || length > 8) return "unchecked" as const;
    if (length > b.length) return "short" as const;
    let value = keepMarker ? (b[0] ?? 0) : (b[0] ?? 0) & (0xff >> length);
    let unknown = value === 0xff >> length;
    for (let i = 1; i < length; i++) {
      value = value * 256 + (b[i] ?? 0);
      unknown &&= b[i] === 0xff;
    }
    return { value, length, unknown };
  };
  for (let at = 0; at < size; ) {
    const id = await number(at, true);
    if (typeof id === "string") return id;
    const length = await number(at + id.length, false);
    if (typeof length === "string") return length;
    if (length.unknown) return "unchecked";
    const end = at + id.length + length.length + length.value;
    if (end > size) return "short";
    if (id.value === 0x18538067) return "whole";
    at = end;
  }
  return "short";
}

const RATES: Record<string, number[]> = {
  one: [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
  two: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
};

/** What the first frame of an MP3 (an Info or Xing header) says the stream holds, if it says. */
function stated(b: Uint8Array, at: number): { frames?: number; bytes?: number } {
  const mpeg1 = (((b[at + 1] ?? 0) >> 3) & 3) === 3;
  const mono = (b[at + 3] ?? 0) >> 6 === 3;
  const side = mpeg1 ? (mono ? 17 : 32) : mono ? 9 : 17;
  // A checksum moves the header two bytes on in some writers.
  const tag = [at + 4 + side, at + 6 + side].find((i) => /^(Info|Xing)$/.test(text(b, i, 4)));
  if (b[at] !== 0xff || tag === undefined || tag + 16 > b.length) return {};
  const data = view(b);
  const flags = data.getUint32(tag + 4);
  const counted = flags & 1 ? { frames: data.getUint32(tag + 8) } : {};
  return flags & 2 ? { ...counted, bytes: data.getUint32(tag + (flags & 1 ? 12 : 8)) } : counted;
}

/**
 * MP3 (layer III): frame after frame, the last one whole, and no fewer than it states. One that
 * states no length may be cut between two frames with nothing to show it, so it is not checked.
 */
function mp3(b: Uint8Array): Wholeness {
  let at = 0;
  if (text(b, 0, 3) === "ID3") {
    at = 10 + [6, 7, 8, 9].reduce((n, i) => n * 128 + (b[i] ?? 0), 0);
  }
  const says = stated(b, at);
  // Its own length runs from the first frame; a cut between two frames shows only against it.
  if (says.bytes && at + says.bytes > b.length) return "short";
  let frames = 0;
  // Writers differ on whether the header's own frame is counted, so one fewer is let be.
  const fewer = () => !says.bytes && frames < (says.frames ?? 0);
  const ends = () => (frames > 0 && (says.bytes || says.frames) ? "whole" : "unchecked");
  while (at < b.length) {
    if (text(b, at, 3) === "TAG") {
      if (at + 128 > b.length) return "short";
      if (fewer()) return "short";
      return at + 128 === b.length ? ends() : "unchecked";
    }
    const [first, second = 0, third = 0] = [b[at], b[at + 1], b[at + 2]];
    if (first === 0xff && b.length - at < 4) return "short";
    // Padding, another tag, or no MP3 at all.
    if (first !== 0xff || (second & 0xe0) !== 0xe0) return "unchecked";
    const version = (second >> 3) & 3;
    const rate = RATES[version === 3 ? "one" : "two"]?.[third >> 4] ?? 0;
    const hertz =
      ([44100, 48000, 32000][(third >> 2) & 3] ?? 0) >> (version === 3 ? 0 : version === 2 ? 1 : 2);
    if (!rate || !hertz) return "unchecked";
    at += Math.floor(((version === 3 ? 144 : 72) * rate * 1000) / hertz) + ((third >> 1) & 1);
    frames += 1;
  }
  if (at > b.length || fewer()) return "short";
  return ends();
}

export async function wholeMedia(read: ReadRange, size: number): Promise<Wholeness> {
  if (size < 16) return "short";
  const head = await read(0, 16);
  if (text(head, 4, 4) === "ftyp") return boxes(read, size);
  if (text(head, 0, 4) === "RIFF") return riff(head, size);
  // RF64 keeps its lengths elsewhere.
  if (text(head, 0, 4) === "RF64") return "unchecked";
  if (view(head).getUint32(0) === 0x1a45dfa3) return webm(read, size);
  return mp3(await read(0, size));
}

/**
 * Decodes the last moment of a sound or a video, in an element of its own. `unshown` is an end that
 * did not arrive or decode in time; `unchecked` states no length, so it has no end to go to.
 */
export function endDecodes(
  url: string,
  tag: "video" | "audio",
  ms = 20_000,
): Promise<"whole" | "unchecked" | "unshown"> {
  return new Promise((resolve) => {
    const media = document.createElement(tag);
    const done = (end: "whole" | "unchecked" | "unshown") => {
      clearTimeout(timer);
      media.onloadedmetadata = media.onseeked = media.onerror = null;
      media.removeAttribute("src");
      media.load();
      resolve(end);
    };
    const timer = setTimeout(() => done("unshown"), ms);
    media.muted = true;
    media.preload = "auto";
    media.crossOrigin = "anonymous";
    media.onerror = () => done("unshown");
    media.onloadedmetadata = () => {
      if (!Number.isFinite(media.duration)) return done("unchecked");
      media.currentTime = Math.max(media.duration - 0.05, 0);
    };
    media.onseeked = () => done("whole");
    media.src = url;
  });
}
