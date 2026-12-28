/** One thing on the table. The whole of it opens it; what is played or answered lies over that. */
import type { CSSProperties } from "react";
import type { Source } from "../../../shared/review/Files.tsx";
import { Button, Icon } from "../../../shared/ui/index.ts";
import { sourceOf } from "../model.ts";
import { PlayKey } from "../PlayKey.tsx";
import { Letters, Look, Wave } from "./Look.tsx";
import type { Box } from "./places.ts";
import { fontOf, groupName, looksOf, soundOf, type Thing } from "./things.ts";

export const cardId = (id: string) => `thing-${id}`;

/** The pictures of a thing side by side, or in two rows where they are many. */
export function Looks({ thing, source, w }: { thing: Thing; source: Source; w: number }) {
  const all = looksOf(thing);
  const stills = all.filter(({ kind }) => kind === "image");
  // Of a clip with moments picked out, the moments: they say at once what happens in it.
  const some = stills.length > 0 ? stills.slice(0, 8) : all.slice(0, 1);
  const first = some.length > 3 ? Math.floor(some.length / 2) : some.length;
  const rows = [some.slice(0, first), some.slice(first)].filter((row) => row.length > 0);
  return rows.map((row) => (
    <span key={row[0]?.path} className="thing-row">
      {row.map((file) => (
        <Look key={file.path} {...{ file, source }} version={thing.version} w={w / row.length} />
      ))}
    </span>
  ));
}

export function Card(props: {
  thing: Thing;
  box: Box;
  source: Source;
  /** What a font writes: the film's own name. */
  sample: string;
  /** He has not looked at it yet. */
  isNew: boolean;
  onOpen(): void;
  /** His answer to a source that did not open. */
  onAnswer?: ((mark: "again" | "leave") => void) | undefined;
}) {
  const { thing, box, source, sample, isNew, onOpen, onAnswer } = props;
  const { kind, title, line, by, mark } = thing;
  const site = sourceOf(thing.source)?.site;
  const sound = soundOf(thing);
  const font = fontOf(thing);
  const looks = looksOf(thing).length > 0;
  const shape = thing.failed
    ? "failed"
    : sound
      ? "sound"
      : font
        ? "font"
        : looks
          ? "look"
          : kind === "fact"
            ? "fact"
            : "words";
  const place = { left: box.x, top: box.y, width: box.w, "--high": `${box.h}px` } as CSSProperties;
  const said = [
    groupName(kind),
    isNew && "new",
    mark === "like" && "you like it",
    mark === "no" && "you said no",
  ].filter(Boolean);
  const name = (
    <button type="button" className="bare thing-open" id={cardId(thing.id)} onClick={onOpen}>
      <span dir="auto">{title}</span>
      <span className="sr-only">, {said.join(", ")}</span>
    </button>
  );
  const small = line ?? (kind === "test" ? "Our own test" : (by ?? site));
  return (
    <article
      className="thing"
      style={place}
      data-thing={thing.id}
      data-shape={shape}
      data-mark={mark}
    >
      {shape === "failed" ? (
        <div className="thing-face">
          <p className="thing-name">
            {name} <b>did not open</b>
          </p>
          <p className="thing-by" dir="auto">
            {mark === "again" ? "The team tries it again." : thing.failed}
          </p>
          {onAnswer && mark !== "again" && (
            <p className="thing-keys">
              <Button onClick={() => onAnswer("again")}>Try again</Button>
              <Button onClick={() => onAnswer("leave")}>Leave it</Button>
            </p>
          )}
        </div>
      ) : shape === "sound" && sound ? (
        <div className="thing-face">
          <PlayKey
            url={source.client.mediaUrl(source.film, sound.path, thing.version)}
            name={title}
          />
          <span className="thing-sound">
            {name}
            <Wave thing={thing} source={source} file={sound} n={65} />
          </span>
        </div>
      ) : shape === "fact" ? (
        <div className="thing-face" data-number={title.length <= NUMBER ? "" : undefined}>
          {name}
          <p>
            {line && title.length <= NUMBER && <b dir="auto">{line}</b>}
            {(by ?? site) && (
              <small className="thing-by" dir="auto">
                {by ?? site}
              </small>
            )}
          </p>
        </div>
      ) : shape === "words" ? (
        <div className="thing-face">
          {name}
          {small && (
            <p className="thing-by" dir="auto">
              {small}
            </p>
          )}
        </div>
      ) : (
        <>
          <div className="thing-face">
            {font ? (
              <Letters {...{ thing, source, sample }} file={font} />
            ) : (
              <Looks {...{ thing, source }} w={box.w} />
            )}
          </div>
          {!font && (
            <div className="thing-words">
              {name}
              {small && (
                <small className="thing-by" dir="auto">
                  {small}
                </small>
              )}
            </div>
          )}
          {font && name}
        </>
      )}
      {mark === "like" && (
        <span className="thing-heart">
          <Icon name="heart" />
        </span>
      )}
      {isNew && !mark && (
        <span className="thing-new" aria-hidden="true">
          New
        </span>
      )}
    </article>
  );
}

/** A fact as short as this is a number, and read as one. */
export const NUMBER = 8;
