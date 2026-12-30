/** What stands for a place in the strip and in the bar: a picture of it, or a sign. */
import type { Source } from "../../../shared/review/Files.tsx";
import { Icon } from "../../../shared/ui/index.ts";
import { reload } from "../../../shared/ui/loads.ts";
import { Picture } from "../../../shared/ui/Picture.tsx";
import { looksOf, signOf, type Thing } from "./things.ts";

export function Thumb({ thing, source }: { thing: Thing | undefined; source: Source }) {
  const [file] = thing ? looksOf(thing) : [];
  if (!thing || !file) {
    return (
      <span className="strip-blank">
        <Icon name={thing ? signOf(thing.kind) : "info"} />
      </span>
    );
  }
  const url = source.client.mediaUrl(source.film, file.path, thing.version);
  return file.kind === "video" ? (
    <video
      src={`${url}#t=1`}
      crossOrigin="anonymous"
      muted
      playsInline
      preload="metadata"
      onError={reload}
    />
  ) : (
    <Picture src={url} alt="" draggable={false} />
  );
}

/** The one that stands for many: one he liked, else the first with a picture, else the first. */
export const faceOf = (finds: readonly Thing[]) => {
  const seen = finds.filter((one) => looksOf(one).length > 0);
  return seen.find(({ mark }) => mark === "like") ?? seen[0] ?? finds[0];
};

/** Four of all that was found, as one picture. */
export function Mosaic({ things, source }: { things: readonly Thing[]; source: Source }) {
  const seen = things.filter((one) => looksOf(one).length > 0).slice(0, 4);
  return (
    <span className="strip-blank strip-mosaic" data-n={seen.length}>
      {seen.length === 0 ? (
        <Icon name="films" />
      ) : (
        seen.map((thing) => <Thumb key={thing.id} {...{ thing, source }} />)
      )}
    </span>
  );
}
