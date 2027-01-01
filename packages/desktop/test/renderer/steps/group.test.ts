import { afterEach, expect, jest, test } from "bun:test";
import { type Clip, createGroup, REST_MS } from "../../../src/renderer/shared/player/group.ts";

/** A clip that shows a picture only when told to, and keeps what the player did with it. */
function fake(rate: number, frames: number) {
  const listeners = new Map<string, () => void>();
  let tell: ((now: number, m: { mediaTime: number }) => void) | undefined;
  const did: string[] = [];
  let time = 0;
  const video = {
    duration: frames / rate,
    paused: true,
    seeking: false,
    readyState: 4,
    playbackRate: 1,
    get currentTime() {
      return time;
    },
    set currentTime(t: number) {
      time = t;
      did.push(`at ${Math.floor(t * rate)}`);
    },
    play: async () => {
      video.paused = false;
      did.push("play");
      listeners.get("play")?.();
    },
    pause: () => {
      video.paused = true;
      did.push("pause");
      listeners.get("pause")?.();
    },
    requestVideoFrameCallback: (done: typeof tell) => {
      tell = done;
      return 1;
    },
    cancelVideoFrameCallback: () => {},
    addEventListener: (type: string, listener: () => void) => listeners.set(type, listener),
    removeEventListener: () => {},
  };
  const show = (n: number) => {
    time = Math.max(time, n / rate);
    tell?.(0, { mediaTime: n / rate });
  };
  return { clip: { video, frames, rate } satisfies Clip, video, did, show };
}

function pair() {
  const a = fake(30, 90);
  const b = fake(60, 240);
  const group = createGroup();
  group.set(
    new Map([
      ["a", a.clip],
      ["b", b.clip],
    ]),
  );
  group.lead("a");
  a.show(0);
  b.show(0);
  return { a, b, group };
}

afterEach(() => jest.useRealTimers());

test("a second is the same second in every clip, whatever its rate and length", () => {
  const { a, b, group } = pair();
  expect(group.rate()).toBe(60);
  expect(group.current()).toMatchObject({ frames: 240, shown: 0 });
  group.go(90);
  expect([a.did.at(-1), b.did.at(-1)]).toEqual(["at 45", "at 90"]);
  a.show(45);
  expect(group.current().shown).toBeUndefined();
  b.show(90);
  expect(group.current().shown).toBe(90);
  expect(group.seconds("a")).toBe(1.5);
  // Past its end a clip keeps its last picture.
  group.go(200);
  expect([a.did.at(-1), b.did.at(-1)]).toEqual(["at 89", "at 200"]);
});

test("they leave together, once each stands on its picture", () => {
  const { a, b, group } = pair();
  group.go(60);
  group.toggle();
  a.show(30);
  expect(a.did).not.toContain("play");
  b.show(60);
  expect([a.did.at(-1), b.did.at(-1)]).toEqual(["play", "play"]);
  expect(group.current().playing).toBe(true);
});

test("a clip that falls behind the one that is heard catches up, and that one is left alone", () => {
  const { a, b, group } = pair();
  group.toggle();
  a.video.currentTime = 1;
  b.video.currentTime = 0.95;
  a.show(30);
  expect(b.video.playbackRate).toBeGreaterThan(1);
  expect(a.video.playbackRate).toBe(1);
  // It keeps its speed until it is there, and a difference nobody sees changes nothing.
  b.video.currentTime = 0.99;
  a.show(30);
  expect(b.video.playbackRate).toBeGreaterThan(1);
  b.video.currentTime = 1.01;
  a.show(30);
  expect(b.video.playbackRate).toBe(1);
  b.video.currentTime = 0.98;
  a.show(30);
  expect(b.video.playbackRate).toBe(1);
  b.video.currentTime = 0.5;
  a.show(30);
  expect(b.video.currentTime).toBe(1);
});

test("a stop puts every clip on the picture he saw", () => {
  const { a, b, group } = pair();
  group.toggle();
  a.show(31);
  expect(group.current().wanted).toBe(62);
  group.pause();
  // The first stands on it already.
  expect([a.did.at(-1), b.did.at(-1)]).toEqual(["pause", "at 62"]);
  expect([a.video.paused, b.video.paused]).toEqual([true, true]);
  expect(group.current()).toMatchObject({ playing: false, wanted: 62 });
  // One more picture came through after the stop.
  b.show(62);
  a.show(32);
  expect(a.did.at(-1)).toBe("at 31");
  a.show(31);
  expect(group.current()).toMatchObject({ shown: 62, wanted: 62 });
});

test("another clip beside them keeps the second", () => {
  const { a, group } = pair();
  group.go(90);
  const c = fake(25, 100);
  group.set(
    new Map([
      ["a", a.clip],
      ["c", c.clip],
    ]),
  );
  expect(group.rate()).toBe(30);
  expect(group.current().wanted).toBe(45);
  c.show(0);
  expect(c.did.at(-1)).toBe("at 37");
});

test("a new version joins the one that plays, and takes its place without a stop", () => {
  const old = fake(30, 300);
  const made = fake(30, 300);
  const group = createGroup();
  group.set(new Map([["film", old.clip]]));
  old.show(0);
  group.toggle();
  old.show(60);
  const both = new Map([
    ["film", old.clip],
    ["next", made.clip],
  ]);
  group.set(both);
  // It waits a little ahead of where the film is, and the film goes on.
  made.show(0);
  expect(made.did.at(-1)).toBe("at 72");
  expect([old.video.paused, made.video.paused]).toEqual([false, true]);
  // It was not there in time: it waits further ahead.
  old.show(72);
  made.show(72);
  expect(made.video.paused).toBe(true);
  expect(made.did.at(-1)).toBe("at 96");
  made.show(96);
  old.show(95);
  expect([made.video.paused, group.stands("next")]).toEqual([true, false]);
  old.show(96);
  expect([made.video.paused, group.stands("next")]).toEqual([false, true]);
  group.set(new Map([["film", made.clip]]));
  expect([old.video.paused, made.video.paused]).toEqual([true, false]);
  expect(group.current()).toMatchObject({ playing: true, wanted: 96 });
  made.show(97);
  expect(group.current()).toMatchObject({ playing: true, wanted: 97 });
  expect(old.did.filter((one) => one === "pause")).toHaveLength(1);
});

test("a new version that comes while the film stands goes to its picture first", () => {
  const old = fake(30, 300);
  const made = fake(30, 300);
  const group = createGroup();
  group.set(new Map([["film", old.clip]]));
  group.go(60);
  old.show(0);
  old.show(60);
  group.set(
    new Map([
      ["film", old.clip],
      ["next", made.clip],
    ]),
  );
  made.show(0);
  expect(group.stands("next")).toBe(false);
  made.show(60);
  expect(group.stands("next")).toBe(true);
  const before = made.did.length;
  group.set(new Map([["film", made.clip]]));
  expect(group.current()).toMatchObject({ wanted: 60, shown: 60, playing: false });
  expect(made.did).toHaveLength(before);
});

test("while he looks at the frames the place moves and no clip follows, until Play", () => {
  const { a, b, group } = pair();
  group.look(true);
  const before = a.did.length;
  group.go(90);
  group.step(2);
  expect(group.current()).toMatchObject({ wanted: 92, shown: 92, playing: false });
  expect(group.seconds("a")).toBeCloseTo(46 / 30, 2);
  expect(a.did).toHaveLength(before);
  // Whatever a clip still says of itself moves nothing.
  a.show(3);
  expect(group.current().wanted).toBe(92);
  group.toggle();
  expect([a.did.at(-1), b.did.at(-1)]).toEqual(["at 46", "at 92"]);
  a.show(46);
  b.show(92);
  expect([a.did.at(-1), b.did.at(-1)]).toEqual(["play", "play"]);
});

test("a look around a place plays it and is back where he was", async () => {
  const { a, b, group } = pair();
  group.go(60);
  a.show(60);
  b.show(120);
  const back = group.current().wanted;
  group.around(20, 40);
  expect(group.current()).toMatchObject({ wanted: 20, playing: true });
  a.show(10);
  b.show(20);
  a.show(15);
  expect(group.current()).toMatchObject({ playing: true, wanted: 30 });
  // Asked for another one meanwhile, he still comes back to where he was.
  group.around(4, 8);
  a.show(2);
  b.show(4);
  a.show(4);
  expect(group.current()).toMatchObject({ playing: false, wanted: back });
  // A stop of his own leaves him where he stopped.
  group.around(20, 40);
  a.show(10);
  b.show(20);
  a.show(14);
  group.toggle();
  expect(group.current()).toMatchObject({ playing: false, wanted: 28 });
  a.show(25);
  expect(group.current().wanted).toBe(28);
});

test("parts of two clips play as one: each from its own second, and only so long", () => {
  const a = fake(30, 300);
  const b = fake(30, 300);
  const group = createGroup();
  group.set(
    new Map([
      ["a", { ...a.clip, from: 2, lasts: 4 }],
      ["b", { ...b.clip, from: 3, lasts: 4 }],
    ]),
  );
  expect(group.current().frames).toBe(120);
  for (const [one, first] of [
    [a, 60],
    [b, 90],
  ] as const) {
    one.show(0);
    one.show(first);
  }
  group.go(30);
  expect([a.did.at(-1), b.did.at(-1)]).toEqual(["at 90", "at 120"]);
  a.show(90);
  b.show(120);
  group.go(119);
  expect([a.did.at(-1), b.did.at(-1)]).toEqual(["at 179", "at 209"]);
});

test("clips that play round and round rest at the end and begin again together", () => {
  jest.useFakeTimers();
  const a = fake(30, 90);
  const group = createGroup({ loops: true });
  group.set(new Map([["a", { ...a.clip, lasts: 1 }]]));
  a.show(0);
  group.toggle();
  a.show(29);
  expect(group.current()).toMatchObject({ playing: true, wanted: 29 });
  a.video.seeking = false;
  a.show(29);
  jest.advanceTimersByTime(REST_MS);
  expect(a.did.at(-1)).toBe("at 0");
  a.show(0);
  expect(a.did.at(-1)).toBe("play");
  // A press on Pause holds them, also while they rest.
  a.show(29);
  group.toggle();
  jest.advanceTimersByTime(REST_MS);
  expect(group.current().playing).toBe(false);
});
