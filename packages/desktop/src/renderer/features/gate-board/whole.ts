/**
 * Whether a picture, a sound or a video is all there. A browser shows the top of a half-written
 * picture and calls it loaded, so each container is walked to its end.
 */

const text = (b: Uint8Array, at: number, n: number) =>
  String.fromCharCode(...b.subarray(at, at + n));
const view = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);

const CHANNELS: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };

/** Every chunk to IEND, and pixel data that inflates to every row. */
async function png(b: Uint8Array): Promise<boolean> {
  const data = view(b);
  const pixels: Uint8Array[] = [];
  let needed = 0;
  for (let at = 8; at + 12 <= b.length; ) {
    const length = data.getUint32(at);
    const type = text(b, at + 4, 4);
    if (at + 12 + length > b.length) return false;
    if (type === "IHDR") {
      const bits = (b[at + 16] ?? 0) * (CHANNELS[b[at + 17] ?? 0] ?? 1);
      const row = 1 + Math.ceil((data.getUint32(at + 8) * bits) / 8);
      // Interlaced rows come in passes; there the zlib stream ending well has to do.
      needed = b[at + 20] ? 1 : data.getUint32(at + 12) * row;
    }
    if (type === "IDAT") pixels.push(b.subarray(at + 8, at + 8 + length));
    if (type === "IEND") return needed > 0 && (await inflated(pixels)) >= needed;
    at += 12 + length;
  }
  return false;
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
function jpeg(b: Uint8Array): boolean {
  let at = 2;
  while (at + 1 < b.length) {
    if (b[at] !== 0xff) return false;
    const marker = b[at + 1] ?? 0;
    if (marker === 0xd9) return true;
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
  return false;
}

/** Block by block to the trailer. */
function gif(b: Uint8Array): boolean {
  const table = (flags: number) => (flags & 0x80 ? 3 * 2 ** ((flags & 7) + 1) : 0);
  let at = 13 + table(b[10] ?? 0);
  const skip = () => {
    while (at < b.length && b[at]) at += (b[at] ?? 0) + 1;
    at += 1;
  };
  while (at < b.length) {
    const kind = b[at];
    if (kind === 0x3b) return true;
    if (kind === 0x21) at += 2;
    else if (kind === 0x2c) at += 11 + table(b[at + 9] ?? 0);
    else return false;
    skip();
  }
  return false;
}

const riff = (b: Uint8Array, size: number) => size >= 8 + view(b).getUint32(4, true);

export async function wholePicture(b: Uint8Array): Promise<boolean> {
  if (b.length < 16) return false;
  if (text(b, 1, 3) === "PNG") return png(b);
  if (b[0] === 0xff && b[1] === 0xd8) return jpeg(b);
  if (text(b, 0, 4) === "GIF8") return gif(b);
  if (text(b, 0, 4) === "RIFF") return riff(b, b.length);
  const svg = new TextDecoder().decode(b);
  return /<svg[\s>]/.test(svg) && /(<\/svg\s*>|<svg[^>]*\/>)\s*(<!--[\s\S]*?-->\s*)*$/.test(svg);
}

/** Reads bytes `from` up to `to` of the file. */
export type ReadRange = (from: number, to: number) => Promise<Uint8Array>;

/** MP4, M4A and MOV: the boxes add up to the file, and the index and the data are both there. */
async function boxes(read: ReadRange, size: number): Promise<boolean> {
  const found = new Set<string>();
  let at = 0;
  while (at + 8 <= size) {
    const head = await read(at, Math.min(at + 16, size));
    let length = view(head).getUint32(0);
    if (length === 1 && head.length >= 16) length = Number(view(head).getBigUint64(8));
    if (length < 8 || at + length > size) return false;
    found.add(text(head, 4, 4));
    at += length;
  }
  return at === size && found.has("moov") && found.has("mdat");
}

/** WebM: the segment's stated length fits. A stream that states none cannot be checked. */
async function webm(read: ReadRange, size: number): Promise<boolean> {
  const number = async (at: number, keepMarker: boolean) => {
    const b = await read(at, Math.min(at + 8, size));
    const length = Math.clz32(b[0] ?? 0) - 23;
    if (length < 1 || length > 8 || length > b.length) return undefined;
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
    const length = id && (await number(at + id.length, false));
    if (!id || !length || length.unknown) return false;
    const end = at + id.length + length.length + length.value;
    if (end > size) return false;
    if (id.value === 0x18538067) return true;
    at = end;
  }
  return false;
}

const RATES: Record<string, number[]> = {
  one: [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
  two: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
};

/** MP3 (layer III): frame after frame, the last one whole. */
function mp3(b: Uint8Array): boolean {
  let at = 0;
  if (text(b, 0, 3) === "ID3") {
    at = 10 + [6, 7, 8, 9].reduce((n, i) => n * 128 + (b[i] ?? 0), 0);
  }
  let frames = 0;
  while (at < b.length) {
    if (text(b, at, 3) === "TAG") return frames > 0 && at + 128 <= b.length;
    const [first, second = 0, third = 0] = [b[at], b[at + 1], b[at + 2]];
    if (first !== 0xff || (second & 0xe0) !== 0xe0) return false;
    const version = (second >> 3) & 3;
    const rate = RATES[version === 3 ? "one" : "two"]?.[third >> 4] ?? 0;
    const hertz =
      ([44100, 48000, 32000][(third >> 2) & 3] ?? 0) >> (version === 3 ? 0 : version === 2 ? 1 : 2);
    if (!rate || !hertz) return false;
    at += Math.floor(((version === 3 ? 144 : 72) * rate * 1000) / hertz) + ((third >> 1) & 1);
    frames += 1;
  }
  return frames > 0 && at === b.length;
}

export async function wholeMedia(read: ReadRange, size: number): Promise<boolean> {
  if (size < 16) return false;
  const head = await read(0, 16);
  if (text(head, 4, 4) === "ftyp") return boxes(read, size);
  if (text(head, 0, 4) === "RIFF") return riff(head, size);
  if (view(head).getUint32(0) === 0x1a45dfa3) return webm(read, size);
  return mp3(await read(0, size));
}

/** Decodes the last moment of a sound or a video, in an element of its own. */
export function endDecodes(url: string, tag: "video" | "audio", ms = 20_000): Promise<boolean> {
  return new Promise((resolve) => {
    const media = document.createElement(tag);
    const done = (whole: boolean) => {
      clearTimeout(timer);
      media.onloadedmetadata = media.onseeked = media.onerror = null;
      media.removeAttribute("src");
      media.load();
      resolve(whole);
    };
    const timer = setTimeout(() => done(false), ms);
    media.muted = true;
    media.preload = "auto";
    media.crossOrigin = "anonymous";
    media.onerror = () => done(false);
    media.onloadedmetadata = () => {
      if (!Number.isFinite(media.duration)) return done(false);
      media.currentTime = Math.max(media.duration - 0.05, 0);
    };
    media.onseeked = () => done(true);
    media.src = url;
  });
}
