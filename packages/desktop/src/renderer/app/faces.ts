/**
 * The one picture that stands for a step in the film strip: what he said yes to, else the first
 * sketch or find of it. None where the step has nothing to look at yet.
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

export function faceOf(detail: RoomFilmResponse, step: StepId): Face | undefined {
  const chosen = chosenIn(detail, step);
  if (chosen && SEEN.test(chosen.path)) {
    return face(chosen.path, `s.${chosen.round}`, chosen.media.seconds);
  }
  const row = detail.gates.find(({ gate }) => gate.stage === step);
  const rounds = [...(row?.earlier ?? []), ...(row?.submission ? [row.submission] : [])].reverse();
  for (const { shown } of rounds) {
    const media = shown?.media.find(({ path, w }) => w && SEEN.test(path));
    if (shown && media) return face(media.path, `s.${shown.round}`, media.seconds);
  }
  if (step === "explore") {
    for (const { find, media, preview } of detail.table?.finds ?? []) {
      const seen = media.find(({ path, w }) => w && SEEN.test(path)) ?? preview;
      if (seen)
        return face(seen.path, "s.find", find.file === seen.path ? seen.seconds : undefined);
    }
  }
  // Of the step that is open: what the team has saved last.
  if (detail.stage !== step) return undefined;
  const made = detail.work?.files.find(({ path, kind }) => kind !== "audio" && SEEN.test(path));
  return made && face(made.path, `s.${made.at}`);
}
