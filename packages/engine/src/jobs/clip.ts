/**
 * A clip: one page from one second to another, as a finished video with its sound. The whole film
 * of a page is a clip of all its seconds. It is the `page-film` job, so it is drawn, tried again,
 * cancelled and told of as a scene is.
 */
import { basename, dirname, join } from "node:path";
import type { PageRunners } from "@framevise/spec";
import { filmPath } from "../film/confine.ts";
import { type Exec, localExec } from "../media/exec.ts";
import { probe } from "../media/measure.ts";
import type { FilmBorder } from "./page-copy.ts";
import { PAGE_FILM_KIND, type PageFilmInput } from "./page-film.ts";

export interface Clip {
  /** The film folder, as the command found it (`filmBorder`). */
  film: FilmBorder;
  runners: PageRunners;
  /** The page, by its path in the film; it can read its own folder and nothing else. */
  page: string;
  w: number;
  h: number;
  fps: number;
  /** The seconds of the page's clock it shows, from the first up to the last. */
  from: number;
  to: number;
  /**
   * A finished sound file, by its path in the film, and the second of it heard with the first
   * picture; a clip without it has no sound track. Cut, or filled with silence, to the clip's length.
   */
  sound?: { path: string; from: number };
  /** All of it is filmed; else what is as it was in a clip made before is not. */
  anew?: true;
  /** Half the size, at most 30 pictures a second, packed once: far quicker. */
  draft?: true;
  /** Where the video goes, by its path in the film. */
  path: string;
}

/** The job that makes the clip, to submit with the film's slug; it gives a `PageFilmOutput`. */
export async function clipJob(
  clip: Clip,
  exec: Exec = localExec,
): Promise<{ kind: string; input: PageFilmInput }> {
  const { film, page, fps, sound, from: begin, to: end, ...rest } = clip;
  const [from, to] = [Math.round(begin * fps), Math.round(end * fps)];
  if (!(from >= 0 && to > from)) {
    throw new Error(
      `a clip from second ${begin} to second ${end} shows nothing: give it a start at 0 or later ` +
        "and an end after its start",
    );
  }
  if (sound) {
    const { audio, duration } = await probe(filmPath(film.dir, sound.path), exec);
    if (!audio) throw new Error(`${sound.path} has no sound: name a sound file, such as a WAV`);
    if (sound.from >= duration) {
      throw new Error(
        `${sound.path} is ${duration.toFixed(1)} s long, and the clip would begin at second ` +
          `${sound.from} of it: name a longer sound, or start earlier`,
      );
    }
  }
  return {
    kind: PAGE_FILM_KIND,
    input: {
      ...{ ...rest, film, fps, from, to, scene: { name: page }, clip: sound ? { sound } : {} },
      ...{ project: join(film.dir, dirname(page)), composition: basename(page) },
    },
  };
}
