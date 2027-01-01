import { afterEach, expect, jest, test } from "bun:test";
import { probe } from "../../../src/renderer/shared/player/mp4.ts";
import {
  createTransport,
  UNCONFIRMED_MS,
  type Video,
} from "../../../src/renderer/shared/player/transport.ts";

/** A video element that presents a frame only when told to. */
function fake() {
  const listeners = new Map<string, () => void>();
  let frame: ((now: number, m: { mediaTime: number }) => void) | undefined;
  const sought: number[] = [];
  let time = 0;
  const video = {
    duration: 10,
    paused: true as boolean,
    seeking: false,
    readyState: 4,
    get currentTime() {
      return time;
    },
    set currentTime(t: number) {
      time = t;
      sought.push(t);
    },
    play: async () => {},
    pause: () => {},
    requestVideoFrameCallback: (done: typeof frame) => {
      frame = done;
      return 1;
    },
    cancelVideoFrameCallback: () => {},
    addEventListener: (type: string, listener: () => void) => listeners.set(type, listener),
    removeEventListener: () => {},
  } satisfies Video;
  return { video, sought, present: (n: number) => frame?.(0, { mediaTime: n / 30 }) };
}

afterEach(() => jest.useRealTimers());

test("frame n is sought at the middle of the frame and said only once it is on screen", () => {
  const { video, sought, present } = fake();
  const transport = createTransport(30);
  transport.attach(video, 300);
  present(0);
  transport.go(45);
  expect(sought.at(-1)).toBe(45.5 / 30);
  expect(transport.current()).toMatchObject({ wanted: 45, shown: 0 });
  present(45);
  expect(transport.current()).toMatchObject({ wanted: 45, shown: 45 });
});

test("presses made during a seek add up, and one more seek follows", () => {
  const { video, sought, present } = fake();
  const transport = createTransport(30);
  transport.attach(video, 300);
  present(0);
  for (let i = 0; i < 5; i++) transport.step(1);
  expect(sought).toHaveLength(2);
  present(1);
  expect(sought.at(-1)).toBe(5.5 / 30);
  present(5);
  expect(transport.current().shown).toBe(5);
});

test("it stays inside the film, and keeps the frame across another file", () => {
  const first = fake();
  const transport = createTransport(30);
  transport.attach(first.video, 100);
  first.present(0);
  transport.go(500);
  first.present(99);
  expect(transport.current()).toMatchObject({ wanted: 99, shown: 99 });
  const other = fake();
  transport.attach(other.video, 100);
  expect(transport.current().shown).toBeUndefined();
  expect(other.sought.at(-1)).toBe(99.5 / 30);
});

test("an MP4's index says its frames, rate and sound", async () => {
  const box = (type: string, ...body: Uint8Array[]) => {
    const length = 8 + body.reduce((n, b) => n + b.length, 0);
    const out = new Uint8Array(length);
    new DataView(out.buffer).setUint32(0, length);
    out.set(new TextEncoder().encode(type), 4);
    let at = 8;
    for (const part of body) {
      out.set(part, at);
      at += part.length;
    }
    return out;
  };
  const words = (...n: number[]) => {
    const out = new Uint8Array(n.length * 4);
    n.forEach((v, i) => {
      new DataView(out.buffer).setUint32(i * 4, v);
    });
    return out;
  };
  const handler = (kind: string) =>
    box("hdlr", words(0, 0), new TextEncoder().encode(kind), words(0));
  const trak = (kind: string) =>
    box(
      "trak",
      box(
        "mdia",
        box("mdhd", words(0, 0, 0, 15360, 0)),
        handler(kind),
        box("minf", box("stbl", box("stts", words(0, 1, 90, 512)))),
      ),
    );
  const file = (...traks: Uint8Array[]) => {
    const bytes = Buffer.concat([box("ftyp", words(0)), box("moov", ...traks), box("mdat")]);
    return probe(async (from, to) => new Uint8Array(bytes.subarray(from, to)), bytes.length);
  };
  expect(await file(trak("vide"), trak("soun"))).toEqual({
    frames: 90,
    rate: 30,
    sound: true,
    exact: true,
    variable: false,
  });
  expect(await file(trak("vide"))).toMatchObject({ sound: false });
  expect(await file()).toBeUndefined();
});

test("a seek that is never confirmed does not lose what was asked for meanwhile", () => {
  jest.useFakeTimers();
  const { video, sought, present } = fake();
  const events = new Map<string, () => void>();
  video.addEventListener = (type: string, listener: () => void) => events.set(type, listener);
  const transport = createTransport(30);
  transport.attach(video, 300);
  present(0);
  transport.go(1);
  transport.go(40);
  // No frame comes, after the seek or after it is asked once more.
  events.get("seeked")?.();
  jest.advanceTimersByTime(UNCONFIRMED_MS);
  events.get("seeked")?.();
  jest.advanceTimersByTime(UNCONFIRMED_MS);
  expect(sought.at(-1)).toBe(40.5 / 30);
  expect(transport.current()).toMatchObject({ wanted: 40, shown: undefined });
});

test("reading the file's frame count keeps the frame already on screen", () => {
  const { video, sought, present } = fake();
  const transport = createTransport(30);
  transport.attach(video);
  present(0);
  transport.attach(video, 300);
  expect(transport.current()).toMatchObject({ shown: 0, frames: 300 });
  expect(sought).toHaveLength(1);
});

test("a rate learnt late counts the frame on screen again", () => {
  const { video, sought, present } = fake();
  const transport = createTransport(30);
  transport.attach(video, 75);
  present(0);
  // Played and paused 1.4 s in: frame 42 at the film's rate, frame 35 at the file's.
  transport.go(42);
  present(42);
  transport.attach(video, 75, 25);
  expect(transport.current()).toMatchObject({ shown: 35, wanted: 35 });
  expect(sought).toHaveLength(2);
});

test("a rate learnt before anything is on screen seeks again at that rate", () => {
  const { video, sought } = fake();
  const transport = createTransport(30);
  transport.attach(video);
  transport.attach(video, 75, 25);
  expect(sought.at(-1)).toBe(0.5 / 25);
});

test("a file that is ready only once it plays still goes to the frame it is stopped on", () => {
  const { video, sought, present } = fake();
  const events = new Map<string, () => void>();
  video.addEventListener = (type: string, listener: () => void) => events.set(type, listener);
  const transport = createTransport(30);
  transport.attach(video, 300);
  present(0);
  transport.play();
  video.paused = false;
  events.get("loadeddata")?.();
  present(41);
  video.paused = true;
  transport.go(40);
  expect(sought.at(-1)).toBe(40.5 / 30);
});
