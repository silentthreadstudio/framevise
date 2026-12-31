/**
 * One find of a question, large: what there is to see or to hear, its name under it, and what he can
 * say of it. A press opens it; a clip plays right where it stands.
 */
import type { CSSProperties } from "react";
import type { Source } from "../../../shared/review/Files.tsx";
import { Icon } from "../../../shared/ui/index.ts";
import { sourceOf } from "../model.ts";
import { PlayKey } from "../PlayKey.tsx";
import { NUMBER } from "./Card.tsx";
import { ClipStill, PlayHere } from "./ClipFace.tsx";
import { Letters, Look, Wave } from "./Look.tsx";
import { Says } from "./Says.tsx";
import { fontOf, groupName, looksOf, signOf, soundOf, type Thing } from "./things.ts";

/** About as wide as a picture stands here: its small copy is made for that. */
const WIDE = 400;

export interface TileProps {
  thing: Thing;
  source: Source;
  /** What a font writes: the film's own name. */
  sample: string;
  /** The only find: what is to say of it stands beside it. */
  alone?: boolean;
  /** What he writes in the field is on this one. */
  selected: boolean;
  isNew: boolean;
  /** The find that it was looked for because of. */
  parent?: string | undefined;
  comments: number;
  onOpen(): void;
  onSay?: ((says: "like" | "no" | undefined) => void) | undefined;
  onComment?: (() => void) | undefined;
  onAnswer?: ((mark: "again" | "leave") => void) | undefined;
}

/** What is seen of it small: its pictures, up to four, or its clip. */
export function looksSmall(thing: Thing) {
  const all = looksOf(thing);
  const stills = all.filter((file) => file.kind === "image");
  return stills.length > 0 ? stills.slice(0, 4) : all.slice(0, 1);
}

/** Width by height of its picture; what has none, or shows several, takes a wide card. */
export function ratioOf(thing: Thing): number {
  const [one, another] = looksSmall(thing);
  if (thing.failed || another || !one?.w || !one.h) return 16 / 10;
  // A strip or a ribbon would leave its row no height, or no width.
  return Math.min(2.6, Math.max(0.5, one.w / one.h));
}

/** The picture itself, or what stands in its place. */
export function Face(props: Pick<TileProps, "thing" | "source" | "sample">) {
  const { thing, source, sample } = props;
  const { kind, title, line, by, version, failed } = thing;
  const looks = looksSmall(thing);
  const font = fontOf(thing);
  const sound = soundOf(thing);
  if (failed) {
    return (
      <span className="tile-words" data-failed="">
        <Icon name="warn" />
        <b>{thing.mark === "again" ? "The team tries it again" : "Did not open"}</b>
        <span dir="auto">{failed}</span>
      </span>
    );
  }
  const [one] = looks;
  if (one?.kind === "video") {
    return (
      <ClipStill
        url={source.client.mediaUrl(source.film, one.path, version)}
        seconds={one.seconds}
      />
    );
  }
  if (one) {
    return (
      <span className="tile-looks" data-n={looks.length}>
        {looks.map((file) => (
          <Look key={file.path} {...{ file, source, version }} w={WIDE} />
        ))}
      </span>
    );
  }
  if (font) {
    return (
      <span className="tile-words">
        <Letters {...{ thing, source, sample }} file={font} />
      </span>
    );
  }
  if (sound) {
    return (
      <span className="tile-sound">
        <Icon name={kind === "voice" ? "voice" : "song"} />
        <Wave {...{ thing, source }} file={sound} n={33} />
        <span dir="auto">{line ?? by}</span>
      </span>
    );
  }
  if (kind === "fact") {
    const number = title.length <= NUMBER;
    return (
      <span className="tile-words" data-fact="">
        <b data-number={number ? "" : undefined} dir="auto">
          {number ? title : (line ?? title)}
        </b>
      </span>
    );
  }
  return (
    <span className="tile-words">
      <Icon name={signOf(kind)} />
      <span dir="auto">{line ?? by ?? sourceOf(thing.source)?.site ?? "Our test"}</span>
    </span>
  );
}

export function Tile(props: TileProps) {
  const { thing, source, alone, selected, isNew, parent, comments } = props;
  const { onOpen, onSay, onComment, onAnswer } = props;
  const { id, kind, title, line, mark, failed, found, elsewhere } = thing;
  const looks = looksSmall(thing);
  const sound = soundOf(thing);
  const fact = kind === "fact" && looks.length === 0;
  const clip = !failed && looks[0]?.kind === "video" ? looks[0] : undefined;
  // A number stands large in the place of the picture: under it stands what it counts.
  const large = fact && (title.length <= NUMBER || !line);
  const name = large ? (line ?? sourceOf(thing.source)?.site ?? "") : title;
  const site = elsewhere ? sourceOf(thing.source)?.site : undefined;
  const url = (path: string) => source.client.mediaUrl(source.film, path, thing.version);
  return (
    <li
      className="tile"
      data-thing={id}
      data-said={mark === "like" || mark === "no" ? mark : undefined}
      data-selected={selected ? "" : undefined}
      data-words={looks.length === 0 ? "" : undefined}
      style={{ "--ratio": ratioOf(thing) } as CSSProperties}
    >
      <div className="tile-face">
        <button
          type="button"
          className="bare tile-open"
          aria-label={`${title}. ${groupName(kind)}. Open it`}
          onClick={onOpen}
        >
          <Face {...{ thing, source }} sample={props.sample} />
        </button>
        <span className="tile-tags">
          {isNew && !mark && <span data-new="">New</span>}
          {site && <span>{site}</span>}
        </span>
        {clip && <PlayHere url={url(clip.path)} name={title} />}
        {sound && !failed && <PlayKey url={url(sound.path)} name={title} />}
      </div>
      <p className="tile-name" dir="auto" aria-hidden={large ? undefined : true}>
        {name}
      </p>
      {alone && looks.length > 0 && line && (
        <p className="tile-line" dir="auto">
          {line}
        </p>
      )}
      {parent && (
        <p className="tile-from" dir="auto">
          Because of: {parent}
        </p>
      )}
      {failed
        ? onAnswer &&
          mark !== "again" && (
            <span className="tile-keys">
              <button type="button" onClick={() => onAnswer("again")}>
                Try again
              </button>
              <button type="button" onClick={() => onAnswer("leave")}>
                Leave it
              </button>
            </span>
          )
        : found && <Says {...{ thing, comments, onSay, onComment }} />}
    </li>
  );
}
