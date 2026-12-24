/** The small pictures of the video on screen. One sheet is held: the one of what is watched. */
import { useEffect, useState } from "react";
import type { RoomClient } from "../../shared/engine/index.ts";
import type { TimelineState } from "../../shared/engine/use-timeline.ts";
import { followPictures, type Pictures, sentence } from "./pictures.ts";

const load = async (url: string, signal: AbortSignal) => {
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error(`${response.status}`);
  return response.blob();
};

const later = (run: () => void, ms: number) => {
  const timer = setTimeout(run, ms);
  return () => clearTimeout(timer);
};

export function usePictures(
  client: Pick<RoomClient, "timeline">,
  film: string,
  path: string | undefined,
  revision: string,
  /** The timeline of `path`, as the lanes have it. */
  lanes: TimelineState | undefined,
): Pictures {
  const key = `${film}\n${path}\n${revision}`;
  const [found, setFound] = useState<{ key: string; pictures: Pictures }>();
  const timeline = typeof lanes === "object" && "timeline" in lanes ? lanes.timeline : undefined;

  useEffect(() => {
    if (!path || !timeline) return;
    const give = (pictures: Pictures) => setFound({ key, pictures });
    return followPictures({ client, film, path, timeline, give, load, later });
  }, [client, film, path, key, timeline]);

  if (typeof lanes === "object" && "why" in lanes) return { why: sentence(lanes.why) };
  return found?.key === key ? found.pictures : "coming";
}
