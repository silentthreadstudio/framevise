/**
 * What the render of a scene leaves, by the kind of page the film pins: a folder of numbered
 * pictures from HyperFrames, one video from a page framevise draws itself. This is the only place
 * that chooses between the two. The video lies where the pictures would, beside the same stamp.
 */
import { type FormatId, runnerOf } from "@framevise/spec";
import { filmPath } from "../film/confine.ts";
import { framesFolder, type Part } from "../film/picture.ts";
import type { FilmFolder } from "../film/read.ts";
import type { BeatRender } from "../media/assemble.ts";
import { HYPERFRAMES_KIND } from "./hyperframes.ts";

/** Whether jobs of `kind` render a scene: HyperFrames', and `page-film`, of framevise's own pages. */
export const rendersScene = (kind: string) => kind === HYPERFRAMES_KIND || kind === "page-film";

/** Where the render of `part` in `format` is kept, there yet or not. */
export function renderOf(
  { dir, film }: Pick<FilmFolder, "dir" | "film">,
  part: Pick<Part, "id" | "first">,
  format: FormatId,
): BeatRender {
  const folder = framesFolder(part.id, format);
  if (runnerOf(film.runners).kind === "page") {
    return { video: filmPath(dir, `${folder}/scene.mp4`) };
  }
  return { frames: filmPath(dir, folder), start: part.first };
}
