/** Builds the films and beats the cue tests resolve: valid Film Spec v0, only the timing varies. */
import type { Beat, BeatFilm, BeatRef, Driver, Format, FormatId } from "@framevise/spec";

const FORMAT: Format = {
  w: 1920,
  h: 1080,
  safe: {
    title: { x: 96, y: 54, w: 1728, h: 972 },
    action: { x: 48, y: 27, w: 1824, h: 1026 },
    captions: { x: 192, y: 880, w: 1536, h: 160 },
  },
  floors: { textPx: 40, labelCapPx: 54 },
};

export const VOICE: Extract<Driver, { kind: "voice" }> = {
  kind: "voice",
  take: "take-1",
  words: "timeline/words.json",
  aligner: { model: "forced-aligner", stepMs: 80 },
};

export function film(
  beats: BeatRef[],
  opts: {
    fps?: BeatFilm["fps"];
    formats?: FormatId[];
    driver?: Driver;
    runners?: BeatFilm["runners"];
  } = {},
): BeatFilm {
  const formats = opts.formats ?? ["16x9", "9x16", "1x1"];
  return {
    $schema: "film.v0.json",
    specVersion: 0,
    id: "cue-test",
    title: "Cue test",
    fps: opts.fps ?? 30,
    runners: opts.runners ?? { hyperframes: "0.10.52" },
    formats: Object.fromEntries(formats.map((f) => [f, FORMAT])),
    world: { seed: 1, tokens: {}, text: {} },
    timeline: { driver: opts.driver ?? VOICE },
    beats,
    sound: {
      mix: { targetLufs: { film: -16, share: -16, short: -14 }, maxDbtp: -2, bed: false },
    },
  };
}

export function beatRef(id: string, dur: number, voice?: BeatRef["voice"]): BeatRef {
  return { id, dur, dir: `beats/${id}/`, ...(voice ? { voice } : {}) };
}

export function beat(id: string, parts: Partial<Pick<Beat, "triggers" | "cues" | "sfx">>): Beat {
  return {
    id,
    triggers: parts.triggers ?? {},
    cues: parts.cues ?? {},
    sfx: parts.sfx ?? [],
    roots: { "16x9": `beats/${id}/16x9.html` },
  };
}
