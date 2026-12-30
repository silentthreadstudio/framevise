/** A look as one still picture. */
import type { Source } from "../../../shared/review/Files.tsx";
import { reload } from "../../../shared/ui/loads.ts";
import { Picture } from "../../../shared/ui/Picture.tsx";
import { type Item, isClip } from "../use-clips.tsx";

/** One picture of a video, at its second; a look that is a picture is that picture. */
export function Still({ item, source, second }: { item: Item; source: Source; second: number }) {
  const url = source.client.mediaUrl(source.film, item.path, source.revision);
  return isClip(item) ? (
    <video
      src={`${url}#t=${second}`}
      crossOrigin="anonymous"
      muted
      preload="metadata"
      tabIndex={-1}
      aria-hidden="true"
      onError={reload}
    />
  ) : (
    <Picture src={url} alt="" />
  );
}
