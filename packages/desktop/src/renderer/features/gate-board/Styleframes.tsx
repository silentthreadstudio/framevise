/**
 * The styleframes: each moment of the plan in each format. Stills show fitted to the window, to be
 * compared, or at true pixels (one still pixel on one screen pixel). A region dragged on one becomes
 * a note.
 */
import type { Box, FormatId, Note, RoomMoment } from "@framevise/spec";
import type { CSSProperties } from "react";
import type { DraftNote, OpenNote } from "../../shared/review/draft.ts";
import type { Source } from "../../shared/review/Files.tsx";
import type { FilmShape } from "../../shared/review/film-json.ts";
import { count } from "../../shared/review/model.ts";
import { Button, Segmented } from "../../shared/ui/index.ts";
import { clock, formatName } from "../../shared/words.ts";
import { focusNote, NoteForm, regionOf } from "./NoteForm.tsx";
import { Still } from "./Still.tsx";

export type Scale = "true" | "fit";

export interface StyleframesProps {
  moments: readonly RoomMoment[];
  formats: readonly FormatId[];
  shape: FilmShape | undefined;
  files: Source;
  scale: Scale;
  onScale(scale: Scale): void;
  /** Screen pixels per CSS pixel. */
  ratio: number;
  drafts: readonly DraftNote[];
  /** The notes the film already holds. */
  notes: readonly Note[];
  /** The note form left open, if one is. */
  open: OpenNote | undefined;
  onOpen(open: OpenNote | undefined): void;
  /** Absent once the gate takes no more notes. */
  onNote?: (note: Omit<DraftNote, "key">) => void;
}

export const momentId = (moment: string) => `moment-${moment}`;

export function filmTime(shape: FilmShape | undefined, moment: RoomMoment): number | undefined {
  const start = shape?.starts[moment.beat];
  return start === undefined ? undefined : Math.round((start + moment.t) * 1000) / 1000;
}

export function Styleframes(props: StyleframesProps) {
  const { moments, formats, shape, scale, onScale } = props;
  return (
    <div className="styleframes">
      <div className="scale">
        <Segmented label="Size of the stills">
          <button type="button" aria-pressed={scale === "fit"} onClick={() => onScale("fit")}>
            Fit to window
          </button>
          <button type="button" aria-pressed={scale === "true"} onClick={() => onScale("true")}>
            True pixels
          </button>
        </Segmented>
        <p className="muted">
          {count(moments.length, "picture")} × {count(formats.length, "format")}
          {scale === "true" && " · one still pixel per screen pixel"}
        </p>
      </div>
      {moments.map((moment, i) => (
        <Moment
          key={moment.id}
          {...props}
          moment={moment}
          number={i + 1}
          time={filmTime(shape, moment)}
        />
      ))}
    </div>
  );
}

const fieldsOf = (box: Box | undefined): OpenNote["fields"] => ({
  x: box ? String(box.x) : "",
  y: box ? String(box.y) : "",
  w: box ? String(box.w) : "",
  h: box ? String(box.h) : "",
});

function Moment(
  props: StyleframesProps & { moment: RoomMoment; number: number; time: number | undefined },
) {
  const {
    moment,
    number,
    time,
    formats,
    shape,
    scale,
    drafts,
    notes,
    open,
    onOpen,
    onNote,
    files,
  } = props;
  const name = `Picture ${number}`;
  const mine = open?.moment === moment.id ? open : undefined;
  const drawing = mine && regionOf(mine.fields);
  /** One note is open at a time, so words are never dropped to make room for another. */
  const begin = (format: FormatId, box?: Box) => {
    const here = open?.moment === moment.id && open.format === format;
    if (here) {
      if (box) onOpen({ ...open, fields: fieldsOf(box) });
    } else if (!open?.text.trim()) {
      onOpen({ moment: moment.id, format, text: "", fields: fieldsOf(box) });
    }
    focusNote();
  };
  const close = () => {
    const opener = mine && document.getElementById(`note-${moment.id}-${mine.format}`);
    onOpen(undefined);
    opener?.focus();
  };
  return (
    <section
      className="moment"
      id={momentId(moment.id)}
      tabIndex={-1}
      aria-label={`${name}: ${moment.why}`}
    >
      <header>
        <p className="muted">
          {name}
          {time !== undefined && ` · at ${clock(time)} in the film`}
        </p>
        <h2 className="why" dir="auto">
          {moment.why}
        </h2>
      </header>
      <div className="stills" data-scale={scale}>
        {formats.map((format) => {
          const still = moment.stills.find((s) => s.format === format);
          if (!still) {
            return (
              <p key={format} className="missing">
                No {formatName(format)} still was submitted for this picture.
              </p>
            );
          }
          const size = shape?.formats[format] ?? { w: still.width, h: still.height };
          const marks = [
            ...notes.flatMap(({ where, id, state, text }) =>
              state !== "closed" && where.format === format && where.time === time && where.region
                ? [{ key: id, box: where.region, old: true, text }]
                : [],
            ),
            ...drafts
              .filter((d) => d.moment === moment.id && d.format === format)
              .flatMap((d) =>
                d.region ? [{ key: d.key, box: d.region, old: false, text: d.text }] : [],
              ),
          ];
          return (
            <figure
              key={format}
              style={
                {
                  "--ratio": still.width / still.height,
                  "--w": `${still.width}px`,
                } as CSSProperties
              }
            >
              <figcaption>
                <span>
                  {formatName(format)}{" "}
                  <span className="muted">{`${still.width} × ${still.height}`}</span>
                </span>
                {onNote && (
                  <Button
                    variant="quiet"
                    id={`note-${moment.id}-${format}`}
                    onClick={() => begin(format)}
                  >
                    Add note
                    <span className="sr-only">
                      {" "}
                      on {name}, {formatName(format)}
                    </span>
                  </Button>
                )}
              </figcaption>
              <Still
                key={files.client.mediaUrl(files.film, still.path, files.revision)}
                name={name}
                scale={scale}
                ratio={props.ratio}
                still={still}
                size={size}
                marks={marks}
                {...(onNote && shape ? { onBox: (box: Box) => begin(format, box) } : {})}
                {...(mine?.format === format && drawing ? { drawing } : {})}
                media={files}
              />
            </figure>
          );
        })}
      </div>
      {mine && onNote && (
        <NoteForm
          title={`Note on ${name}, ${formatName(mine.format)}`}
          size={shape?.formats[mine.format]}
          value={mine}
          onChange={onOpen}
          onCancel={close}
          onAdd={(text, region) => {
            onNote({
              moment: moment.id,
              format: mine.format,
              text,
              ...(time === undefined ? {} : { time }),
              ...(region ? { region } : {}),
            });
            close();
          }}
        />
      )}
    </section>
  );
}
