/** A half-written picture or video is not loaded, whatever the browser draws of it. */
import { describe, expect, test } from "bun:test";
import { deflateSync } from "node:zlib";
import { settled } from "../../../src/renderer/features/gate-board/loads.ts";
import {
  endDecodes,
  wholeMedia,
  wholePicture,
} from "../../../src/renderer/features/gate-board/whole.ts";
import { png } from "./app/png.ts";

const bytes = (...parts: (string | number[] | Uint8Array)[]) =>
  new Uint8Array(Buffer.concat(parts.map((p) => Buffer.from(p as string))));
const u32 = (n: number) => [n >>> 24, (n >> 16) & 255, (n >> 8) & 255, n & 255];
const media = (file: Uint8Array) =>
  wholeMedia(async (from, to) => file.subarray(from, to), file.length);

describe("a picture", () => {
  test("PNG is whole only to its last row", async () => {
    const whole = png(64, 36, [20, 40, 60]);
    expect(await wholePicture(whole)).toBe("whole");
    for (const share of [0.3, 0.9]) {
      expect(await wholePicture(whole.subarray(0, Math.floor(whole.length * share)))).toBe("short");
    }
    // Every chunk intact, half the rows.
    const short = png(64, 36, [20, 40, 60], deflateSync(new Uint8Array(18 * 193)));
    expect(await wholePicture(short)).toBe("short");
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
      expect(await wholePicture(whole)).toBe("whole");
      expect(await wholePicture(whole.subarray(0, whole.length - 3))).toBe("short");
    }
  });
});

describe("a picture that cannot be checked", () => {
  test("is told apart from a short one", async () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg"></svg>';
    expect(await wholePicture(bytes(svg, "<?x y?>"))).toBe("unchecked");
    expect(await wholePicture(bytes("II*", new Uint8Array(40)))).toBe("unchecked");
    expect(await wholePicture(bytes("<svg><svg></svg><rect/>"))).toBe("short");
    const bmp = bytes("BM", [62, 0, 0, 0], new Uint8Array(56));
    expect(await wholePicture(bmp)).toBe("whole");
    expect(await wholePicture(bmp.subarray(0, 40))).toBe("short");
    expect(await wholePicture(new Uint8Array())).toBe("short");
  });
});

describe("a sound or a video", () => {
  const box = (type: string, n: number) => bytes(u32(8 + n), type, new Uint8Array(n));

  test("MP4 boxes add up to the file, with the index and the data", async () => {
    const whole = bytes(box("ftyp", 8), box("moov", 40), box("mdat", 100));
    expect(await media(whole)).toBe("whole");
    expect(await media(whole.subarray(0, 120))).toBe("short");
    expect(await media(bytes(box("ftyp", 8), box("mdat", 100)))).toBe("short");
  });

  test("WAV and MP3 are as long as they say", async () => {
    const wav = bytes("RIFF", [40, 0, 0, 0], "WAVE", new Uint8Array(36));
    expect(await media(wav)).toBe("whole");
    expect(await media(wav.subarray(0, 30))).toBe("short");
    // Two frames of 128 kbit/s at 44.1 kHz: 417 bytes each.
    const frame = bytes([0xff, 0xfb, 0x90, 0], new Uint8Array(413));
    expect(await media(bytes(frame, frame.subarray(0, 100)))).toBe("short");
  });

  test("says it cannot check what it cannot, and never calls that broken", async () => {
    const frame = bytes([0xff, 0xfb, 0x90, 0], new Uint8Array(413));
    const unchecked = [
      // No MP3 here, trailing zeros, and a tag of another kind.
      new Uint8Array(64),
      bytes(frame, frame, new Uint8Array(64)),
      bytes(frame, "APETAGEX", new Uint8Array(32)),
      // A WAV written to a pipe, one still open, an RF64, and a WebM that states no length.
      bytes("RIFF", [255, 255, 255, 255], "WAVE", new Uint8Array(36)),
      bytes("RIFF", [0, 0, 0, 0], "WAVE", new Uint8Array(36)),
      bytes("RF64", [255, 255, 255, 255], "WAVE", new Uint8Array(36)),
      bytes([0x1a, 0x45, 0xdf, 0xa3, 0x84, 1, 2, 3, 4], [0x18, 0x53, 0x80, 0x67, 0xff], [1, 2, 3]),
      // Bytes after the last box.
      bytes(box("ftyp", 8), box("moov", 40), box("mdat", 100), new Uint8Array(20)),
    ];
    for (const file of unchecked) expect(await media(file)).toBe("unchecked");
  });

  test("still calls a cut file short", async () => {
    const webm = bytes([0x1a, 0x45, 0xdf, 0xa3, 0x84, 1, 2, 3, 4], [0x18, 0x53, 0x80, 0x67, 0xc0]);
    expect(await media(bytes(webm, new Uint8Array(16)))).toBe("short");
    const fragmented = bytes(box("ftyp", 8), box("moov", 40), box("mdat", 9), box("moof", 60));
    expect(await media(fragmented.subarray(0, fragmented.length - 20))).toBe("short");
  });
});

describe("a check and an element together", () => {
  test("call ready only what is whole and shown", () => {
    expect(settled("whole", undefined)).toBe("loading");
    expect(settled("whole", true)).toBe("ready");
    expect(settled("whole", false)).toBe("unshown");
    expect(settled("short", true)).toBe("short");
    expect(settled("unchecked", true)).toBe("unchecked");
    // The picture is there and its bytes did not come: not the same as nothing on screen.
    expect(settled("failed", true)).toBe("unread");
    expect(settled("failed", false)).toBe("failed");
    expect(settled("failed", undefined)).toBe("failed");
  });

  test("tell what did not show apart from what cannot be checked", () => {
    // Its bytes cannot be checked, and it never appeared: a tick must not stand for that.
    expect(settled("unchecked", false)).toBe("unshown");
    expect(settled("unchecked", undefined)).toBe("loading");
    expect(settled("unshown", true)).toBe("unshown");
  });
});

/** An element that only does what the test makes it do. */
async function end(then: (media: Record<string, () => void>) => void, duration = 4, ms = 1_000) {
  const media = { duration, load() {}, removeAttribute() {} } as unknown as Record<
    string,
    () => void
  >;
  const before = globalThis.document;
  globalThis.document = { createElement: () => media } as unknown as Document;
  try {
    const answer = endDecodes("u", "audio", ms);
    then(media);
    return await answer;
  } finally {
    globalThis.document = before;
  }
}

describe("the end of a sound or a video", () => {
  test("that is late or fails to load did not show", async () => {
    expect(await end(() => {}, 4, 5)).toBe("unshown");
    expect(await end((media) => media.onerror?.())).toBe("unshown");
  });

  test("is whole once reached, and unchecked where no length is stated", async () => {
    const reached = await end((media) => {
      media.onloadedmetadata?.();
      media.onseeked?.();
    });
    expect(reached).toBe("whole");
    const endless = await end((media) => media.onloadedmetadata?.(), Number.POSITIVE_INFINITY);
    expect(endless).toBe("unchecked");
  });
});

describe("an MP3 that states its length", () => {
  const frame = bytes([0xff, 0xfb, 0x90, 0], new Uint8Array(413));
  /** The first frame of a stream, saying what follows: `flags` 1 counts frames, 2 bytes. */
  const info = (flags: number, ...values: number[]) => {
    const first = new Uint8Array(frame);
    first.set(bytes("Info", u32(flags), ...values.map(u32)), 36);
    return first;
  };

  test("is short when cut between two frames", async () => {
    const whole = bytes(info(3, 3, 417 * 4), frame, frame, frame);
    expect(await media(whole)).toBe("whole");
    expect(await media(whole.subarray(0, 417 * 3))).toBe("short");
    // A tag after it, and bytes after it, do not make up for what is missing.
    const tag = bytes("TAG", new Uint8Array(125));
    expect(await media(bytes(whole, tag))).toBe("whole");
    expect(await media(bytes(info(2, 417 * 4), frame, tag))).toBe("short");
  });

  test("is held to its frame count where it states no bytes", async () => {
    const whole = bytes(info(1, 3), frame, frame, frame);
    expect(await media(whole)).toBe("whole");
    expect(await media(whole.subarray(0, 417 * 2))).toBe("short");
    expect(await media(bytes(info(1, 3), frame, frame))).toBe("whole");
  });
});

describe("an MP3 that states no length", () => {
  const frame = bytes([0xff, 0xfb, 0x90, 0], new Uint8Array(413));

  test("cannot be checked, since a cut between frames leaves no trace", async () => {
    const tag = bytes("TAG", new Uint8Array(125));
    expect(await media(bytes(frame, frame))).toBe("unchecked");
    expect(await media(bytes(frame, frame, tag))).toBe("unchecked");
    // Cut inside a frame it is still provably short.
    expect(await media(bytes(frame, frame.subarray(0, 100)))).toBe("short");
  });

  test("includes a header that counts nothing, as a writer to a pipe leaves it", async () => {
    const first = new Uint8Array(frame);
    first.set(bytes("Info", u32(3), u32(0), u32(0)), 36);
    expect(await media(bytes(first, frame))).toBe("unchecked");
  });
});

describe("a fragmented MP4 cut inside a box header", () => {
  const box = (type: string, body: number | Uint8Array) => {
    const inside = typeof body === "number" ? new Uint8Array(body) : body;
    return bytes(u32(8 + inside.length), type, inside);
  };
  const head = bytes(box("ftyp", 8), box("moov", 40), box("mdat", 100));
  const fragment = bytes(box("moof", 24), box("mdat", 60));

  test("is short, however much of the header is there", async () => {
    const whole = bytes(head, fragment, fragment);
    expect(await media(whole)).toBe("whole");
    for (let part = 1; part < 8; part++) {
      expect(await media(whole.subarray(0, head.length + fragment.length + part))).toBe("short");
    }
  });

  test("is short before its first fragment too, by what its index says", async () => {
    const moov = box("moov", box("mvex", 32));
    const cut = bytes(box("ftyp", 8), moov, box("mdat", 100), box("moof", 24).subarray(0, 6));
    expect(await media(cut)).toBe("short");
  });

  test("is not what a few stray bytes after an ordinary file are", async () => {
    expect(await media(bytes(head, new Uint8Array(6)))).toBe("unchecked");
    expect(await media(bytes(head, fragment, "APETAGEX"))).toBe("unchecked");
  });
});
