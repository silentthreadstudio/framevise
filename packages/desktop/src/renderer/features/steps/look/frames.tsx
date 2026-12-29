/** The four seconds of a look, and the picture at each. */
import { stamp } from "@framevise/spec";
import type { Source } from "../../../shared/review/Files.tsx";
import { type Item, isClip } from "../use-clips.tsx";

/** How many pictures of each video there are. */
const FRAMES = 4;

/** Four seconds that are spread over it, the last one just before its end. */
export const secondsOf = (length: number) =>
  Array.from({ length: FRAMES }, (_, i) => {
    const whole = (length * (i + 1)) / FRAMES;
    return {
      second: Math.round(Math.min(whole, length - 0.1) * 100) / 100,
      // Under a second apart, the clock alone would say the same twice.
      said: length < FRAMES ? `${whole.toFixed(1)} s` : stamp(whole),
    };
  });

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
    />
  ) : (
    <img src={url} crossOrigin="anonymous" alt="" />
  );
}
