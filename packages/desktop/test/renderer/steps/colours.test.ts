/** The state colours of the six steps: words in them, and on them, are readable. */
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const css = readFileSync(
  join(import.meta.dirname, "../../../src/renderer/shared/ui/tokens.css"),
  "utf8",
);
const written = new Map([...css.matchAll(/--([\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2]]));

const hex = (name: string): string => {
  const value = written.get(name) as string;
  return value.startsWith("var(") ? hex(value.slice(6, -1)) : value;
};

function contrast(a: string, b: string): number {
  const [hi, lo] = [a, b]
    .map((name) => {
      const [r, g, b] = [1, 3, 5].map((at) => {
        const c = Number.parseInt(hex(name).slice(at, at + 2), 16) / 255;
        return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      }) as [number, number, number];
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    })
    .sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

const GROUNDS = ["dock", "panel", "raise"];
const PAIRS: [string, string[]][] = [
  ["state-idle", GROUNDS],
  ["state-team", [...GROUNDS, "tint-team"]],
  ["state-yours", GROUNDS],
  ["state-note", [...GROUNDS, "tint-note"]],
  ["state-done", [...GROUNDS, "tint-done"]],
  ["on-done", ["state-done"]],
  ["on-stamp", ["state-yours"]],
  ["deck", ["state-note", "state-team"]],
  ["text", ["tint-note", "tint-team", "tint-done"]],
];

test.each(PAIRS)("--%s reads at 4.5:1 or more where it is used", (ink, grounds) => {
  expect(grounds.filter((ground) => contrast(ink, ground) < 4.5)).toEqual([]);
});
