/**
 * The small pictures of a video: the engine's sheet of them, which of them belongs to a moment, and
 * how they are asked for. They follow the lanes, so they are asked again until they come or the
 * engine says why they do not.
 */
import type { RoomPictures, RoomTimeline } from "@framevise/spec";
import { NO_ANSWER, type RoomClient } from "../engine/index.ts";
import { TIMELINE_MS } from "../engine/use-timeline.ts";

/**
 * The sheet, fetched once, for the engine answers it `no-store`. It is held compressed and decoded
 * only to be drawn from: decoded, it is many times the room's whole cost for it.
 */
export interface Sheet extends RoomPictures {
  data: Blob;
}

export type Pictures = "coming" | { why: string } | { sheet: Sheet };

/**
 * The growing pauses before a silent engine or a failed sheet is asked again. The engine is asked at
 * the last of them for as long as it says nothing; the sheet is given up after it.
 */
export const PAUSES_MS = [1000, 4000, 16_000] as const;
/** How long the sheet may take to come: it is made already, on this machine. */
export const SHEET_LIMIT_MS = 10_000;
export const LOST = "The small pictures did not load.";

/** A picture's time is rounded to the millisecond, so one at a scene's first frame may be before. */
const HAIR = 0.001;

/**
 * The picture nearest `at` among those taken from `from` up to `to`, all in seconds of the video; a
 * moment never shows another scene's picture.
 */
export function nearest(
  times: readonly number[],
  from: number,
  to: number,
  at: number,
): number | undefined {
  let best: number | undefined;
  for (const [i, time] of times.entries()) {
    if (time < from - HAIR || time >= to - HAIR) continue;
    if (best === undefined || Math.abs(time - at) < Math.abs((times[best] as number) - at))
      best = i;
  }
  return best;
}

/**
 * A stretch of the video as pictures side by side on a strip `width` by `height`: each is the one
 * nearest the moment at its own middle. A strip narrower than a picture shows the middle of one.
 */
export function tiles(
  sheet: Pick<Sheet, "w" | "h" | "times">,
  stretch: { from: number; dur: number },
  { width, height }: { width: number; height: number },
): { index: number; x: number; w: number }[] {
  if (!(width > 0 && height > 0)) return [];
  const w = (height * sheet.w) / sheet.h;
  const start = Math.min((width - w) / 2, 0);
  const to = stretch.from + stretch.dur;
  return Array.from({ length: Math.ceil((width - start) / w) }, (_, i) => {
    const x = start + i * w;
    const middle = Math.min(Math.max((x + w / 2) / width, 0), 1);
    const at = stretch.from + middle * stretch.dur;
    const index = nearest(sheet.times, stretch.from, to, at);
    return index === undefined ? [] : [{ index, x, w }];
  }).flat();
}

/**
 * A film of one piece as pictures on a strip: as many as fit at its shape, side by side and all of
 * one width, each the one nearest the moment at its own middle.
 */
export function cells(
  sheet: Pick<Sheet, "w" | "h" | "times">,
  total: number,
  { width, height }: { width: number; height: number },
): { index: number; x: number; w: number }[] {
  if (!(width > 0 && height > 0)) return [];
  const count = Math.max(1, Math.round(width / ((height * sheet.w) / sheet.h)));
  const w = width / count;
  return Array.from({ length: count }, (_, i) => {
    const index = nearest(sheet.times, 0, Number.POSITIVE_INFINITY, ((i + 0.5) / count) * total);
    return index === undefined ? [] : [{ index, x: i * w, w }];
  }).flat();
}

/** The part of a picture, from its middle, that fills a place of `ratio` without being stretched. */
export function filling(
  [x, y, w, h]: readonly [number, number, number, number],
  ratio: number,
): [number, number, number, number] {
  const across = Math.min(w, h * ratio);
  const down = Math.min(h, w / ratio);
  return [x + (w - across) / 2, y + (h - down) / 2, across, down];
}

/** Where picture `index` lies on the sheet: its left, top, width and height. */
export const placeOf = ({ w, h, columns }: Pick<Sheet, "w" | "h" | "columns">, index: number) =>
  [(index % columns) * w, Math.floor(index / columns) * h, w, h] as const;

export interface Follow {
  client: Pick<RoomClient, "timeline">;
  film: string;
  path: string;
  /** What the engine has answered so far: the lanes, and the pictures when they were made. */
  timeline: RoomTimeline;
  give(pictures: Pictures): void;
  load(url: string, signal: AbortSignal): Promise<Blob>;
  /** Runs `run` after `ms`; the answer stops it. */
  later(run: () => void, ms: number): () => void;
}

/** The engine's words as a sentence: without its full stop one reads as cut short. */
export const sentence = (said: string) =>
  `${said.charAt(0).toUpperCase()}${said.slice(1)}${/[.!?]$/.test(said) ? "" : "."}`;

/** Gives the pictures when they come, or why they do not. The answer stops the asking. */
export function followPictures({ client, film, path, timeline, ...to }: Follow): () => void {
  let stopped = false;
  let cancel = () => {};
  let silent = 0;
  const give = (pictures: Pictures) => {
    if (!stopped) to.give(pictures);
  };
  const again = (ms: number) => {
    cancel = to.later(ask, ms);
  };
  const fetchSheet = (pictures: RoomPictures, tried: number) => {
    const asked = new AbortController();
    let over = false;
    /** The first of the answer, the time limit and the stop is the only one heard. */
    const end = (then: () => void) => {
      if (over) return;
      over = true;
      unlimit();
      then();
    };
    const failed = () => {
      const pause = PAUSES_MS[tried];
      if (pause === undefined) give({ why: LOST });
      else cancel = to.later(() => fetchSheet(pictures, tried + 1), pause);
    };
    const unlimit = to.later(
      () =>
        end(() => {
          asked.abort();
          failed();
        }),
      SHEET_LIMIT_MS,
    );
    cancel = () => end(() => asked.abort());
    to.load(pictures.url, asked.signal).then(
      (data) => end(() => give({ sheet: { ...pictures, data } })),
      () => end(failed),
    );
  };
  const settle = ({ pictures, why }: RoomTimeline) => {
    if (pictures) fetchSheet(pictures, 0);
    else if (why) give({ why: sentence(why) });
    else again(TIMELINE_MS);
  };
  const ask = () => {
    client.timeline(film, path).then(
      (found) => {
        if (stopped) return;
        if (found === "making") again(TIMELINE_MS);
        else settle(found);
      },
      (error: Error) => {
        if (stopped) return;
        give({ why: sentence(error.message) });
        if (error.message !== NO_ANSWER) return;
        again(PAUSES_MS[Math.min(silent++, PAUSES_MS.length - 1)] as number);
      },
    );
  };
  settle(timeline);
  return () => {
    stopped = true;
    cancel();
  };
}
