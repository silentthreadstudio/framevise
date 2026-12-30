/** The page of a finished film: the film and its outro as one line of time, and what it says. */
import { expect, test } from "bun:test";
import type { RoomExport, RoomFinished } from "@framevise/spec";
import { join } from "../../../src/renderer/features/steps/export/joined.ts";
import { gives, kept } from "../../../src/renderer/features/steps/export/words.ts";
import type { Group } from "../../../src/renderer/shared/player/group.ts";
import type { Position } from "../../../src/renderer/shared/player/transport.ts";

/** A clip of so many frames that plays when it is told to. */
function clip(frames: number) {
  let now: Position = { shown: 0, wanted: 0, playing: false, frames };
  const listeners = new Set<() => void>();
  const set = (next: Partial<Position>) => {
    now = { ...now, ...next };
    for (const listener of listeners) listener();
  };
  return {
    set,
    current: () => now,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    go: (frame: number) => set({ wanted: frame, shown: frame, playing: false }),
    step: (by: number) => set({ wanted: now.wanted + by }),
    toggle: () => set({ playing: !now.playing }),
    pause: () => set({ playing: false }),
    rate: () => 30,
  };
}

function both() {
  const film = clip(300);
  const outro = clip(75);
  const player = join(film as unknown as Group, outro);
  const heard: number[] = [];
  const end = player.subscribe(() => heard.push(player.current().wanted));
  return { film, outro, player, heard, end };
}

test("the outro comes after the film's last picture, and all of it is one line of time", () => {
  const { film, outro, player } = both();
  expect(player.current().frames).toBe(300);
  player.lasts(2.5);
  expect(player.current().frames).toBe(375);
  player.toggle();
  expect(film.current().playing).toBe(true);
  // It plays to its end and stops there by itself: the outro goes on.
  film.set({ wanted: 299, shown: 299 });
  film.set({ playing: false });
  expect(player.after()).toBe(true);
  expect(outro.current().playing).toBe(true);
  outro.set({ wanted: 40 });
  expect(player.current()).toMatchObject({ wanted: 340, playing: true });
  outro.set({ wanted: 74, playing: false });
  // From the end of it all, once more from the start.
  player.toggle();
  expect(player.after()).toBe(false);
  expect(film.current()).toMatchObject({ wanted: 0, playing: true });
});

test("a jump goes to the clip that has that frame, and stopping before the end stays there", () => {
  const { film, outro, player } = both();
  player.lasts(2.5);
  player.go(320);
  expect([player.after(), outro.current().wanted]).toEqual([true, 20]);
  player.step(-30);
  expect([player.after(), film.current().wanted]).toEqual([false, 290]);
  player.toggle();
  player.toggle();
  expect([player.after(), film.current().playing]).toEqual([false, false]);
  // Switched off while it is seen, the film is seen again.
  player.go(330);
  player.lasts(0);
  expect([player.after(), player.current().frames]).toEqual([false, 300]);
});

test("what Export gives has the length with the outro and says what has to be made", () => {
  const files = (publish: RoomExport["publish"], seconds = 60): RoomFinished => ({
    folder: "~/films/lio/finished",
    original: { path: "finished/Lio.mp4", bytes: 90e6, seconds },
    ...{ publish, send: publish },
  });
  const marked = files({ state: "unmade", about: 36e6 });
  expect(gives(marked, "publish", 62.5)).toBe("One video, 1:02.5, about 36\u00a0MB.");
  expect(kept(marked, "publish")).toBe("It takes a minute or two. Your original is always kept.");
  // The original is there already.
  expect(kept(marked, "original")).toBe("Your original is always kept.");
});
