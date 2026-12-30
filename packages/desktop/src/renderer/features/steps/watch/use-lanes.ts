/** The lanes and the small pictures of the clip on screen, as the engine has made them. */
import { type TimelineState, useTimelines } from "../../../shared/engine/use-timeline.ts";
import type { Pictures } from "../../../shared/player/pictures.ts";
import { usePictures } from "../../../shared/player/use-pictures.ts";
import type { Source } from "../../../shared/review/Files.tsx";
import { type Item, isClip } from "../use-clips.tsx";

export function useLanes(
  source: Source,
  item: Item | undefined,
): { lanes: TimelineState | undefined; pictures: Pictures } {
  const { client, film, revision } = source;
  const path = item && isClip(item) ? item.path : undefined;
  const lanes = useTimelines(client, film, path ? [{ path, revision }] : []).get(path ?? "");
  return { lanes, pictures: usePictures(client, film, path, revision, lanes) };
}
