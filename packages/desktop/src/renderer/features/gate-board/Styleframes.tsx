/**
 * The styleframes: each moment of the plan in each format. Stills show at true pixels (one still pixel
 * on one screen pixel) or fitted to the window, and a region dragged on one becomes a note.
 */
import {
  type Box,
  type FormatId,
  type Note,
  ROOM_TEXT_MAX,
  type RoomMoment,
} from "@framevise/spec";
import { type CSSProperties, type PointerEvent, useEffect, useRef, useState } from "react";
import type { Source } from "./Files.tsx";
import type { FilmShape } from "./film-json.ts";
import { boxProblem, type DraftNote, type Size, toSource } from "./model.ts";

export type Scale = "true" | "fit";

/** Room for the moment's name in front of each note. */
const TEXT_MAX = ROOM_TEXT_MAX - 140;

export interface StyleframesProps {
  moments: readonly RoomMoment[];
  formats: readonly FormatId[];
  shape: FilmShape | undefined;
  source: Source;
  scale: Scale;
  onScale(scale: Scale): void;
  /** Screen pixels per CSS pixel. */
  ratio: number;
  drafts: readonly DraftNote[];
  /** The notes the film already holds. */
  notes: readonly Note[];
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
        <fieldset>
          <legend className="sr-only">Size of the stills</legend>
          <button type="button" aria-pressed={scale === "true"} onClick={() => onScale("true")}>
            True pixels
          </button>
          <button type="button" aria-pressed={scale === "fit"} onClick={() => onScale("fit")}>
            Fit to window
          </button>
        </fieldset>
        <p className="muted">
          {moments.length} moments × {formats.length} formats
          {scale === "true" && " · one still pixel per screen pixel"}
        </p>
      </div>
      {moments.map((moment) => (
        <Moment key={moment.id} {...props} moment={moment} time={filmTime(shape, moment)} />
      ))}
    </div>
  );
}

interface Open {
  format: FormatId;
  box?: Box;
}

function Moment(props: StyleframesProps & { moment: RoomMoment; time: number | undefined }) {
  const { moment, time, formats, shape, scale, drafts, notes, onNote } = props;
  const [open, setOpen] = useState<Open>();
  const opener = useRef<HTMLElement | null>(null);
  const begin = (next: Open) => {
    opener.current = document.getElementById(`note-${moment.id}-${next.format}`);
    setOpen(next);
  };
  const close = () => {
    setOpen(undefined);
    opener.current?.focus();
  };
  const sizeOf = (format: FormatId): Size | undefined =>
    shape?.formats[format] ??
    moment.stills.filter((s) => s.format === format).map((s) => ({ w: s.width, h: s.height }))[0];

  return (
    <section className="moment" id={momentId(moment.id)} tabIndex={-1} aria-label={moment.id}>
      <header>
        <h2>{moment.id}</h2>
        <p className="muted">
          {moment.beat} at {moment.t} s{time !== undefined && ` · film ${time} s`}
        </p>
        <p className="why">{moment.why}</p>
      </header>
      <div className="stills" data-scale={scale}>
        {formats.map((format) => {
          const still = moment.stills.find((s) => s.format === format);
          if (!still) {
            return (
              <p key={format} className="missing">
                No {format} still was submitted for this moment.
              </p>
            );
          }
          const source = sizeOf(format) ?? { w: still.width, h: still.height };
          const marks = [
            ...notes.flatMap(({ where, id, state }) =>
              state !== "closed" && where.format === format && where.time === time && where.region
                ? [{ key: id, box: where.region, old: true }]
                : [],
            ),
            ...drafts
              .filter((d) => d.moment === moment.id && d.format === format)
              .flatMap((d) => (d.region ? [{ key: d.key, box: d.region, old: false }] : [])),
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
                  {format} <span className="muted">{`${still.width} × ${still.height}`}</span>
                </span>
                {onNote && (
                  <button
                    type="button"
                    className="quiet"
                    id={`note-${moment.id}-${format}`}
                    onClick={() => begin({ format })}
                  >
                    Add note
                    <span className="sr-only">
                      {" "}
                      on {moment.id}, {format}
                    </span>
                  </button>
                )}
              </figcaption>
              <Still
                {...props}
                still={still}
                source={source}
                marks={marks}
                {...(onNote && shape ? { onBox: (box: Box) => begin({ format, box }) } : {})}
                {...(open?.format === format && open.box ? { drawing: open.box } : {})}
                media={props.source}
              />
            </figure>
          );
        })}
      </div>
      {open && onNote && (
        <NoteForm
          key={`${open.format}-${JSON.stringify(open.box)}`}
          title={`Note on ${moment.id}, ${open.format}`}
          source={shape?.formats[open.format]}
          box={open.box}
          onCancel={close}
          onAdd={(text, region) => {
            onNote({
              moment: moment.id,
              format: open.format,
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

interface Mark {
  key: string;
  box: Box;
  old: boolean;
}

const percent = (box: Box, { w, h }: Size): CSSProperties => ({
  left: `${(box.x / w) * 100}%`,
  top: `${(box.y / h) * 100}%`,
  width: `${(box.w / w) * 100}%`,
  height: `${(box.h / h) * 100}%`,
});

function Still(props: {
  still: RoomMoment["stills"][number];
  moment: RoomMoment;
  source: Size;
  marks: readonly Mark[];
  drawing?: Box;
  onBox?: (box: Box) => void;
  media: Source;
  scale: Scale;
  ratio: number;
}) {
  const { still, moment, source, marks, drawing, onBox, media, scale, ratio } = props;
  const url = media.client.mediaUrl(media.film, still.path, media.revision);
  const [drag, setDrag] = useState<Box>();
  const from = useRef<{ x: number; y: number }>(undefined);
  const scroller = useRef<HTMLDivElement>(null);
  const [scrolls, setScrolls] = useState(false);

  useEffect(() => {
    const element = scroller.current;
    if (!element) return;
    const watch = new ResizeObserver(() => setScrolls(element.scrollWidth > element.clientWidth));
    watch.observe(element);
    if (element.firstElementChild) watch.observe(element.firstElementChild);
    return () => watch.disconnect();
  }, []);

  const at = (event: PointerEvent<HTMLDivElement>) => {
    const area = event.currentTarget.getBoundingClientRect();
    return {
      point: { x: event.clientX - area.left, y: event.clientY - area.top },
      shown: { w: area.width, h: area.height },
    };
  };
  const boxTo = (event: PointerEvent<HTMLDivElement>) => {
    const { point, shown } = at(event);
    return from.current && toSource(from.current, point, shown, source);
  };

  return (
    // A still wider than its column scrolls, and then it has to take focus to be moved by keyboard.
    <div
      className="still-scroll"
      ref={scroller}
      {...(scrolls ? { tabIndex: 0, role: "group", "aria-label": `${moment.id} still` } : {})}
    >
      <div
        className="still"
        style={
          scale === "true"
            ? { width: still.width / ratio, height: still.height / ratio }
            : { aspectRatio: `${still.width} / ${still.height}` }
        }
      >
        <img
          key={url}
          crossOrigin="anonymous"
          src={url}
          alt={`${moment.id}, ${still.format}. ${moment.why}`}
          draggable={false}
          onLoad={() => media.report(still.path, "ready", media.revision)}
          onError={() => media.report(still.path, "failed", media.revision)}
        />
        <div
          className="region-layer"
          aria-hidden="true"
          data-drawable={onBox ? "" : undefined}
          onPointerDown={(event) => {
            if (!onBox || event.button !== 0) return;
            event.currentTarget.setPointerCapture(event.pointerId);
            from.current = at(event).point;
          }}
          onPointerMove={(event) => from.current && setDrag(boxTo(event))}
          onPointerUp={(event) => {
            const box = boxTo(event);
            const start = from.current;
            from.current = undefined;
            setDrag(undefined);
            const { point } = at(event);
            // A click is not a region.
            if (box && start && Math.hypot(point.x - start.x, point.y - start.y) > 4) onBox?.(box);
          }}
        >
          {marks.map((mark) => (
            <span
              key={mark.key}
              className="region"
              data-old={mark.old ? "" : undefined}
              style={percent(mark.box, source)}
            />
          ))}
          {(drag ?? drawing) && (
            <span
              className="region"
              data-new=""
              style={percent((drag ?? drawing) as Box, source)}
            />
          )}
        </div>
      </div>
    </div>
  );
}

const FIELDS = [
  ["x", "Left"],
  ["y", "Top"],
  ["w", "Width"],
  ["h", "Height"],
] as const;

/** A note and its region. The four fields are how a keyboard marks what a mouse drags. */
export function NoteForm(props: {
  title: string;
  /** The format's size; without it a note takes no region. */
  source: Size | undefined;
  box: Box | undefined;
  onAdd(text: string, region: Box | undefined): void;
  onCancel(): void;
}) {
  const { title, source, box } = props;
  const [text, setText] = useState("");
  const [fields, setFields] = useState(() => ({
    x: box ? String(box.x) : "",
    y: box ? String(box.y) : "",
    w: box ? String(box.w) : "",
    h: box ? String(box.h) : "",
  }));
  const area = useRef<HTMLTextAreaElement>(null);
  useEffect(() => area.current?.focus(), []);

  const typed = Object.values(fields).some((v) => v !== "");
  const region = typed
    ? (Object.fromEntries(
        Object.entries(fields).map(([k, v]) => [k, v === "" ? Number.NaN : Number(v)]),
      ) as Box)
    : undefined;
  const problem = region && source ? boxProblem(region, source) : undefined;
  const ready = /[\p{L}\p{N}\p{P}\p{S}]/u.test(text) && !problem;

  return (
    <form
      className="note-form"
      aria-label={title}
      onSubmit={(event) => {
        event.preventDefault();
        if (ready) props.onAdd(text.trim(), region);
      }}
      onKeyDown={(event) => event.key === "Escape" && props.onCancel()}
    >
      <label>
        {title}
        <textarea
          ref={area}
          rows={3}
          maxLength={TEXT_MAX}
          value={text}
          onChange={(event) => setText(event.target.value)}
        />
      </label>
      {source ? (
        <fieldset>
          <legend>
            Region in source pixels of {source.w} × {source.h} (optional; or drag on the still)
          </legend>
          {FIELDS.map(([key, label]) => (
            <label key={key}>
              {label}
              <input
                type="number"
                min={0}
                value={fields[key]}
                onChange={(event) => setFields({ ...fields, [key]: event.target.value })}
              />
            </label>
          ))}
        </fieldset>
      ) : (
        <p className="muted">film.json could not be read, so a note here takes no region.</p>
      )}
      {problem && <p className="notice bad">{problem}</p>}
      <div className="row">
        <button type="submit" className="secondary" disabled={!ready}>
          Keep note
        </button>
        <button type="button" className="quiet" onClick={props.onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
