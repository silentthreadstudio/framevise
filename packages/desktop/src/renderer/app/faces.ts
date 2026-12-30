/**
 * The picture that stands for a step in the film strip: what he said yes to, and after it what may
 * stand for it where that shows nothing: what was shown, what he liked, and the first finds.
 */
import type { RoomFilmResponse, StepId } from "@framevise/spec";
import { chosenIn } from "../features/steps/chosen.ts";

export interface Face {
  path: string;
  /** Of a clip: its length, where it was measured; the frame of its middle stands. */
  clip?: { seconds?: number | undefined } | undefined;
  /** Another one under the same name is another picture. */
  revision: string;
}

const CLIP = /\.(?:mp4|mov|webm)$/i;
const SEEN = /\.(?:png|jpe?g|webp|gif|svg|mp4|mov|webm)$/i;

const face = (path: string, revision: string, seconds?: number): Face => ({
  path,
  revision,
  ...(CLIP.test(path) ? { clip: { seconds } } : {}),
});

/** How many are tried before the number of the step stands there. */
const TRIED = 6;

/** The best first. None where the step has nothing to look at yet. */
export function facesOf(detail: RoomFilmResponse, step: StepId): Face[] {
  const all: Face[] = [];
  const add = (one: Face) => {
    if (SEEN.test(one.path) && !all.some(({ path }) => path === one.path)) all.push(one);
  };
  const chosen = chosenIn(detail, step);
  if (chosen) add(face(chosen.path, `s.${chosen.round}`, chosen.media.seconds));
  const row = detail.gates.find(({ gate }) => gate.stage === step);
  const rounds = [...(row?.earlier ?? []), ...(row?.submission ? [row.submission] : [])].reverse();
  for (const { shown } of rounds) {
    for (const { path, w, seconds } of shown?.media ?? []) {
      if (w) add(face(path, `s.${shown?.round}`, seconds));
    }
  }
  if (step === "explore") {
    const finds = detail.table?.finds ?? [];
    for (const { find, media, preview } of [
      ...finds.filter(({ mark }) => mark === "like"),
      ...finds,
    ]) {
      const seen = media.find(({ path, w }) => w && SEEN.test(path)) ?? preview;
      if (seen) add(face(seen.path, "s.find", find.file === seen.path ? seen.seconds : undefined));
    }
  }
  // Of the step that is open: what the team has made of the film last, else what it has saved.
  if (all.length === 0 && detail.stage === step) {
    for (const { path, at, seconds } of detail.work?.pictures ?? []) {
      add(face(path, `s.${at}`, seconds));
    }
  }
  if (all.length === 0 && detail.stage === step) {
    const made = detail.work?.files.find(({ path, kind }) => kind !== "audio" && SEEN.test(path));
    if (made) add(face(made.path, `s.${made.at}`));
  }
  return all.slice(0, TRIED);
}
