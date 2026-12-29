/**
 * One find of a question, large: what there is to see or to hear, the heart and the cross on it, and
 * its name under it. A press picks it for the bar, and a second one opens it.
 */
import type { Source } from "../../../shared/review/Files.tsx";
import { Icon } from "../../../shared/ui/index.ts";
import { sourceOf } from "../model.ts";
import { PlayKey } from "../PlayKey.tsx";
import { NUMBER } from "./Card.tsx";
import { Letters, Look, Wave } from "./Look.tsx";
import { fontOf, groupName, looksOf, signOf, soundOf, type Thing } from "./things.ts";

/** About as wide as a picture stands here: its small copy is made for that. */
const WIDE = 320;

export interface TileProps {
  thing: Thing;
  source: Source;
  /** What a font writes: the film's own name. */
  sample: string;
  selected: boolean;
  isNew: boolean;
  /** The find that it was looked for because of. */
  parent?: string | undefined;
  onSelect(): void;
  onOpen(): void;
  onSay?: ((says: "like" | "no" | undefined) => void) | undefined;
  onAnswer?: ((mark: "again" | "leave") => void) | undefined;
}

/** The picture itself, or what stands in its place. */
function Face({ thing, source, sample }: Pick<TileProps, "thing" | "source" | "sample">) {
  const { kind, title, line, by, version, failed } = thing;
  const all = looksOf(thing);
  const stills = all.filter((file) => file.kind === "image");
  const looks = stills.length > 0 ? stills.slice(0, 4) : all.slice(0, 1);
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
  if (looks.length > 0) {
    const [one] = looks;
    return (
      <span
        className="tile-looks"
        data-n={looks.length}
        data-tall={one?.w && one.h && one.h > one.w * 1.1 ? "" : undefined}
      >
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
    return (
      <span className="tile-words" data-fact="">
        <b data-number={title.length <= NUMBER ? "" : undefined} dir="auto">
          {title}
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
  const { thing, source, selected, isNew, parent, onSelect, onOpen, onSay, onAnswer } = props;
  const { id, kind, title, line, mark, failed, found, elsewhere } = thing;
  const sound = soundOf(thing);
  const fact = kind === "fact" && looksOf(thing).length === 0;
  // Of a fact the picture is its own words: under it stands what they count.
  const name = fact ? (line ?? sourceOf(thing.source)?.site ?? "") : title;
  const site = elsewhere ? sourceOf(thing.source)?.site : undefined;
  const key = (says: "like" | "no", label: string) => (
    <button
      type="button"
      className="bare"
      data-says={says}
      aria-label={`${label} ${title}`}
      title={label === "Like" ? "Like" : "Not this"}
      aria-pressed={mark === says}
      onClick={() => onSay?.(mark === says ? undefined : says)}
    >
      <Icon name={says === "like" ? "heart" : "no"} />
    </button>
  );
  return (
    <li
      className="tile"
      data-thing={id}
      data-said={mark === "like" || mark === "no" ? mark : undefined}
      data-selected={selected ? "" : undefined}
      data-full={name}
    >
      <div className="tile-face">
        <button
          type="button"
          className="bare tile-open"
          aria-current={selected || undefined}
          aria-label={`${title}. ${groupName(kind)}${selected ? ". Press again to open it" : ""}`}
          onClick={selected ? onOpen : onSelect}
          onDoubleClick={onOpen}
        >
          <Face {...{ thing, source }} sample={props.sample} />
        </button>
        <span className="tile-tags">
          {isNew && !mark && <span data-new="">New</span>}
          {parent && <span dir="auto">From {parent}</span>}
          {site && <span>{site}</span>}
        </span>
        {sound && !failed && (
          <PlayKey
            url={source.client.mediaUrl(source.film, sound.path, thing.version)}
            name={title}
          />
        )}
        {failed
          ? onAnswer &&
            mark !== "again" && (
              <span className="tile-keys" data-words="">
                <button type="button" className="bare" onClick={() => onAnswer("again")}>
                  Try again
                </button>
                <button type="button" className="bare" onClick={() => onAnswer("leave")}>
                  Leave it
                </button>
              </span>
            )
          : found &&
            onSay && (
              <span className="tile-keys">
                {key("like", "Like")}
                {key("no", "No to")}
              </span>
            )}
      </div>
      <p className="tile-name" dir="auto" aria-hidden={fact ? undefined : true}>
        {name}
      </p>
    </li>
  );
}
