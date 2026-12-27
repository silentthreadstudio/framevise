/** Small pictures and waves for the table: each file is read once, and only as large as it is shown. */
import { useEffect, useState } from "react";
import type { Source } from "../../../shared/review/Files.tsx";
import type { ThingFile } from "./things.ts";

/** How many files are read at one time: the table fills without holding up his hand. */
const AT_ONCE = 3;
let running = 0;
const waiting: (() => void)[] = [];
async function inTurn<T>(work: () => Promise<T>): Promise<T> {
  if (running >= AT_ONCE) await new Promise<void>((go) => waiting.push(go));
  running++;
  try {
    return await work();
  } finally {
    running--;
    waiting.shift()?.();
  }
}

/** The most kept, the oldest forgotten first. */
const KEPT = 160;
interface Memory<T> {
  /** What was made already, so that it is drawn at once when he comes back to it. */
  has(key: string): T | undefined;
  get(key: string, make: () => Promise<T>): Promise<T>;
}
function memory<T>(): Memory<T> {
  const kept = new Map<string, { made?: T; making: Promise<T> }>();
  return {
    has: (key) => kept.get(key)?.made,
    get: (key, make) => {
      const known = kept.get(key);
      if (known) return known.making;
      const one: { made?: T; making: Promise<T> } = { making: inTurn(make) };
      kept.set(key, one);
      one.making.then(
        (made) => {
          one.made = made;
        },
        // It is tried again when it is asked for again.
        () => kept.delete(key),
      );
      const [oldest] = kept.keys();
      if (kept.size > KEPT && oldest !== undefined) kept.delete(oldest);
      return one.making;
    },
  };
}

function useMade<T>(
  of: Memory<T>,
  key: string | undefined,
  make: () => Promise<T>,
): T | "failed" | undefined {
  const [state, setState] = useState<{ key: string; made: T | "failed" }>();
  // biome-ignore lint/correctness/useExhaustiveDependencies: the key names all that it is made from
  useEffect(() => {
    if (key === undefined) return;
    let gone = false;
    of.get(key, make).then(
      (made) => gone || setState({ key, made }),
      () => gone || setState({ key, made: "failed" }),
    );
    return () => {
      gone = true;
    };
  }, [key]);
  if (key === undefined) return undefined;
  return state?.key === key ? state.made : of.has(key);
}

const pictures = memory<ImageBitmap>();
/** A picture made small, `w` pixels wide at the most. One that cannot be made small is `failed`. */
export function useSmall(source: Source, file: ThingFile, version: string, w: number) {
  const { client, film } = source;
  const wide = Math.min(w, file.w ?? w);
  const key = `${film}/${file.path}@${version}/${wide}`;
  return useMade(pictures, key, async () => {
    const bytes = await client.bytes(film, file.path, version);
    const blob = new Blob([bytes as Uint8Array<ArrayBuffer>]);
    return createImageBitmap(blob, { resizeWidth: wide, resizeQuality: "high" });
  });
}

/** The bars of a sound, each from 0 to 1. */
const BARS = 520;
const waves = memory<number[]>();
export function useWave(
  source: Source,
  file: Pick<ThingFile, "path"> | undefined,
  version: string,
) {
  const { client, film } = source;
  const key = file && `${film}/${file.path}@${version}`;
  const made = useMade(waves, key, async () => {
    const bytes = await client.bytes(film, file?.path ?? "", version);
    // Few samples are plenty for a drawing, and a long song stays small in memory.
    const deaf = new OfflineAudioContext(1, 1, 8_000);
    const sound = await deaf.decodeAudioData((bytes as Uint8Array<ArrayBuffer>).slice().buffer);
    const data = sound.getChannelData(0);
    const bars = Array.from({ length: BARS }, (_, i) => {
      let most = 0;
      const end = Math.floor(((i + 1) * data.length) / BARS);
      for (let n = Math.floor((i * data.length) / BARS); n < end; n++) {
        most = Math.max(most, Math.abs(data[n] ?? 0));
      }
      return most;
    });
    const loudest = Math.max(...bars, 0.01);
    return bars.map((bar) => bar / loudest);
  });
  return Array.isArray(made) ? made : undefined;
}

/** `bars` in `n` steps, each the highest of its own. */
export const fewer = (bars: readonly number[], n: number): number[] =>
  Array.from({ length: n }, (_, i) =>
    Math.max(
      ...bars.slice(
        Math.floor((i * bars.length) / n),
        Math.max(Math.floor((i * bars.length) / n) + 1, Math.floor(((i + 1) * bars.length) / n)),
      ),
    ),
  );

/** Clips that play at one time on the table. */
const PLAYING = 8;
const wants: HTMLVideoElement[] = [];
/** Plays the clips he sees, silent, and as many as stay smooth; the others rest on their picture. */
export function seen(clip: HTMLVideoElement, visible: boolean): void {
  const at = wants.indexOf(clip);
  if (visible === at >= 0) return;
  if (visible) wants.push(clip);
  else {
    wants.splice(at, 1);
    clip.pause();
  }
  play();
}

let held = false;
/**
 * The clips stand still while he moves the table: next to a clip that plays, the window is drawn only
 * as often as the clip has pictures, and the move would stutter.
 */
export function hold(moving: boolean): void {
  if (held === moving) return;
  held = moving;
  play();
}

function play(): void {
  for (const [i, one] of wants.entries()) {
    if (i < PLAYING && !held) void one.play().catch(() => {});
    else one.pause();
  }
}
