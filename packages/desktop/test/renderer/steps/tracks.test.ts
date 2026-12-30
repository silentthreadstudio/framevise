import { afterEach, expect, jest, test } from "bun:test";
import { FAR, follow } from "../../../src/renderer/features/steps/watch/mix.ts";

afterEach(() => jest.useRealTimers());

/** A picture and sounds that say when they were begun. */
function both(second: number) {
  const video = Object.assign(new EventTarget(), {
    ...{ currentTime: second, paused: true, seeking: false },
  });
  const sound = { from: undefined as number | undefined, begun: 0 };
  const mix = {
    start: (at: number) => {
      sound.from = at;
      sound.begun++;
    },
    stop: () => {
      sound.from = undefined;
    },
    at: () => sound.from,
  };
  const tell = (event: string, change = {}) => {
    Object.assign(video, change);
    video.dispatchEvent(new Event(event));
  };
  /** It plays on for a moment. */
  const plays = (at: number) => {
    video.currentTime = at;
    jest.advanceTimersByTime(10);
  };
  return { video, sound, mix, tell, plays };
}

test("the sounds begin, stop and jump with the picture", () => {
  jest.useFakeTimers();
  const { video, sound, mix, tell, plays } = both(3);
  const end = follow(video, mix);
  tell("playing", { paused: false });
  // It says so before its picture runs.
  plays(3);
  expect(sound.from).toBeUndefined();
  plays(3.1);
  expect(sound.from).toBe(3.1);
  tell("seeking", { seeking: true });
  expect(sound.from).toBeUndefined();
  tell("seeked", { seeking: false, currentTime: 20 });
  plays(20.1);
  expect(sound.from).toBe(20.1);
  tell("pause", { paused: true });
  expect(sound.from).toBeUndefined();
  // A jump while it stands still makes no sound.
  tell("seeked", { currentTime: 5 });
  plays(5);
  expect(sound.from).toBeUndefined();
  end();
  tell("playing", { paused: false });
  plays(6);
  expect(sound.from).toBeUndefined();
});

test("they are begun again only where the picture is somewhere else", () => {
  jest.useFakeTimers();
  const { video, sound, mix, tell, plays } = both(2.9);
  const end = follow(video, mix);
  tell("playing", { paused: false });
  plays(3);
  video.currentTime = 3 + FAR / 2;
  jest.advanceTimersByTime(600);
  expect(sound.begun).toBe(1);
  video.currentTime = 3 + FAR * 2;
  jest.advanceTimersByTime(600);
  expect(sound.begun).toBe(2);
  expect(sound.from).toBe(3 + FAR * 2);
  end();
});
