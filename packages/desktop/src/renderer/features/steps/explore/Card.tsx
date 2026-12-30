/**
 * One find on the table, on the shared card: a picture or what stands for one, its name, and under
 * them the two keys. They never lie on the picture.
 */
import type { CSSProperties } from "react";
import type { Source } from "../../../shared/review/Files.tsx";
import { Button, Card as Part, Tag } from "../../../shared/ui/index.ts";
import { sourceOf } from "../model.ts";
import { PlayKey } from "../PlayKey.tsx";
import { ClipStill, PlayHere } from "./ClipFace.tsx";
import { Letters, Look, Wave } from "./Look.tsx";
import { type Box, SHORT } from "./places.ts";
import { Says, type SaysProps } from "./Says.tsx";
import { fontOf, groupName, looksOf, soundOf, type Thing } from "./things.ts";

export const cardId = (id: string) => `thing-${id}`;

/** A fact as short as this is a number, and read as one. */
export const NUMBER = 8;

/** More than one picture of a thing stand side by side; where there are many, the first four. */
function Looks({ thing, source, w }: { thing: Thing; source: Source; w: number }) {
  const all = looksOf(thing);
  const stills = all.filter(({ kind }) => kind === "image");
  const some = stills.length > 0 ? stills.slice(0, 4) : all.slice(0, 1);
  const [one] = some;
  if (one?.kind === "video") {
    const url = source.client.mediaUrl(source.film, one.path, thing.version);
    return (
      <span className="find-looks">
        <ClipStill url={url} seconds={one.seconds} />
        <PlayHere url={url} name={thing.title} />
      </span>
    );
  }
  return (
    <span className="find-looks" data-n={some.length}>
      {some.map((file) => (
        <Look key={file.path} {...{ file, source }} version={thing.version} w={w} />
      ))}
    </span>
  );
}

export interface CardProps {
  thing: Thing;
  /** Where it lies in its region. */
  box: Box;
  /** One line of a list: words and a sound, and no picture. */
  row: boolean;
  source: Source;
  /** What a font writes: the film's own name. */
  sample: string;
  /** He has not looked at it yet. */
  isNew: boolean;
  comments: number;
  onComment?: SaysProps["onComment"];
  onOpen(): void;
  /** His like or no. Absent where it would reach nobody. */
  onSay?: ((says: "like" | "no" | undefined) => void) | undefined;
  /** His answer to a source that did not open. */
  onAnswer?: ((mark: "again" | "leave") => void) | undefined;
}

export function Card(props: CardProps) {
  const { thing, box, row, source, sample, isNew, comments } = props;
  const { onOpen, onSay, onComment, onAnswer } = props;
  const { kind, title, line, by, mark, failed, found } = thing;
  const sound = soundOf(thing);
  const font = fontOf(thing);
  const looks = looksOf(thing).length > 0;
  const number = kind === "fact" && title.length <= NUMBER;
  const small = line ?? by ?? sourceOf(thing.source)?.site ?? (kind === "test" ? "Our test" : "");
  const says = mark === "like" || mark === "no" ? mark : undefined;
  // What he reads under the name, and what stands where the picture would.
  let under: string | undefined;
  let picture: React.ReactNode;
  if (failed) {
    under = mark === "again" ? "The team tries it again." : "Did not open";
    if (!row) picture = <span className="find-words">{failed}</span>;
  } else if (row) {
    under = small || undefined;
  } else if (looks) {
    picture = <Looks {...{ thing, source }} w={box.w} />;
  } else if (font) {
    picture = <Letters {...{ thing, source, sample }} file={font} />;
  } else if (sound) {
    picture = (
      <span className="find-sound">
        <Wave {...{ thing, source }} file={sound} n={33} />
      </span>
    );
  } else if (number) {
    picture = <span className="find-number">{title}</span>;
    under = line;
  } else {
    picture = (
      <span className="find-words" dir="auto">
        {small}
      </span>
    );
  }
  const keys = failed ? (
    onAnswer && mark !== "again" ? (
      <>
        <Button onClick={() => onAnswer("again")}>Try again</Button>
        <Button onClick={() => onAnswer("leave")}>Leave it</Button>
      </>
    ) : undefined
  ) : found ? (
    <Says {...{ thing, comments, onSay, onComment }} />
  ) : undefined;
  return (
    <div
      className="find"
      data-thing={thing.id}
      data-row={row ? "" : undefined}
      data-short={row && title.length <= SHORT ? "" : undefined}
      data-said={says}
      data-failed={failed ? "" : undefined}
      style={{ left: box.x, top: box.y, width: box.w, height: box.h } as CSSProperties}
    >
      <Part
        id={cardId(thing.id)}
        name={title}
        line={under}
        picture={picture}
        foot={keys}
        chosen={says === "like"}
        refused={says === "no"}
        onOpen={onOpen}
      >
        {sound && !failed && !looks && (
          <PlayKey
            url={source.client.mediaUrl(source.film, sound.path, thing.version)}
            name={title}
          />
        )}
        {isNew && !says && <Tag tone="agent">New</Tag>}
        <span className="sr-only">{groupName(kind)}</span>
      </Part>
    </div>
  );
}
