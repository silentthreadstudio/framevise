import { expect, test } from "bun:test";
import {
  APART,
  cards,
  type Fan,
  follow,
  placed,
  under,
} from "../../../src/renderer/features/steps/layers/layout.ts";

const fan: Fan = { frames: 3600, left: 60, right: 940, at: 690, close: 7 };

test("all of the film stands across the stage, and he is where he is", () => {
  expect(placed(fan, 0)).toBeCloseTo(60);
  expect(placed(fan, 3599)).toBeCloseTo(940);
  const all = cards(fan);
  expect(all[0]?.frame).toBe(0);
  expect(all.length).toBeGreaterThan(18);
  expect(all.length).toBeLessThan(60);
});

test("they stand in the order of time, closer in time around him", () => {
  const all = cards(fan).filter(({ out }) => out === 1);
  for (const [i, one] of all.entries()) {
    const next = all[i + 1];
    if (!next) break;
    expect(next.frame).toBeGreaterThan(one.frame);
    expect(next.x).toBeGreaterThan(one.x);
  }
  const near = all.filter(({ frame }) => Math.abs(frame - fan.at) < 16);
  expect(near.length).toBeGreaterThan(4);
  expect((all.at(-1)?.frame ?? 0) - (all.at(-2)?.frame ?? 0)).toBeGreaterThan(60);
});

test("no frame jumps while he moves through the film", () => {
  let before = new Map(cards(fan).map(({ frame, x }) => [frame, x]));
  let xs = [...before.values()];
  for (let at = 690; at < 760; at += 0.25) {
    const now = cards({ ...fan, at });
    for (const { frame, x } of now) {
      const had = before.get(frame);
      // One that is new comes from behind another.
      const from = had ?? xs.toSorted((a, b) => Math.abs(a - x) - Math.abs(b - x))[0] ?? 0;
      expect(Math.abs(from - x)).toBeLessThan(6);
    }
    before = new Map(now.map(({ frame, x }) => [frame, x]));
    xs = [...before.values()];
  }
});

test("every single frame stands there where he goes frame by frame", () => {
  const all = cards({ ...fan, close: 1.2 }).filter(({ out }) => out > 0.5);
  for (const near of [689, 690, 691]) expect(all.some(({ frame }) => frame === near)).toBe(true);
});

test("the one under the pointer, and a clip of a few frames", () => {
  const all = cards(fan);
  expect(under(all, placed(fan, 0) - 40)).toBe(0);
  const one = all.find(({ frame, out }) => frame > 1000 && out === 1);
  expect(under(all, (one?.x ?? 0) + APART / 4)).toBe(one?.frame as number);
  const short = cards({ frames: 3, left: 0, right: 300, at: 0, close: 2 });
  expect(short.map(({ frame }) => frame)).toEqual([0, 1, 2]);
  expect(cards({ frames: 1, left: 0, right: 300, at: 0, close: 2 })).toHaveLength(1);
});

test("what follows arrives, does not pass, and does not hang on the pictures a second", () => {
  const run = (rate: number) => {
    const spring = { now: 0, speed: 0 };
    let most = 0;
    for (let i = 0; i < rate / 5; i++) {
      follow(spring, 1, 12, 1 / rate);
      most = Math.max(most, spring.now);
    }
    expect(most).toBeLessThanOrEqual(1);
    return spring.now;
  };
  expect(run(60)).toBeCloseTo(run(120), 3);
  const spring = { now: 0, speed: 0 };
  let moves = 0;
  while (follow(spring, 1, 12, 1 / 60)) moves++;
  expect(moves).toBeLessThan(90);
  expect(spring.now).toBe(1);
});
