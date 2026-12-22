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
import type { DraftNote, OpenNote } from "./draft.ts";
import { BROKEN, type Source } from "./Files.tsx";
import type { FilmShape } from "./film-json.ts";
import { useWhole } from "./loads.ts";
import { boxProblem, type Size, toSource } from "./model.ts";
import { wholePicture } from "./whole.ts";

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
  /** The note form left open, if one is. */
  open: OpenNote | undefined;
  onOpen(open: OpenNote | undefined): void;
  /** Absent once the gate takes no more notes. */
  onNote?: (note: Omit<DraftNote, "key">) => void;
}

const NOTE_TEXT = "note-text";

/** Brings the open note form into view and into the hands. */
export function focusNote() {
  requestAnimationFrame(() => document.getElementById(NOTE_TEXT)?.focus());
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

const fieldsOf = (box: Box | undefined): OpenNote["fields"] => ({
  x: box ? String(box.x) : "",
  y: box ? String(box.y) : "",
  w: box ? String(box.w) : "",
  h: box ? String(box.h) : "",
});

/** The region the four fields spell: none when all are empty, NaN where one is. */
function regionOf(fields: OpenNote["fields"]): Box | undefined {
  if (Object.values(fields).every((v) => v === "")) return undefined;
  return Object.fromEntries(
    Object.entries(fields).map(([k, v]) => [k, v === "" ? Number.NaN : Number(v)]),
  ) as Box;
}

function Moment(props: StyleframesProps & { moment: RoomMoment; time: number | undefined }) {
  const { moment, time, formats, shape, scale, drafts, notes, open, onOpen, onNote } = props;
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
                    onClick={() => begin(format)}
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
                key={props.source.client.mediaUrl(
                  props.source.film,
                  still.path,
                  props.source.revision,
                )}
                still={still}
                source={source}
                marks={marks}
                {...(onNote && shape ? { onBox: (box: Box) => begin(format, box) } : {})}
                {...(mine?.format === format && drawing ? { drawing } : {})}
                media={props.source}
              />
            </figure>
          );
        })}
      </div>
      {mine && onNote && (
        <NoteForm
          title={`Note on ${moment.id}, ${mine.format}`}
          source={shape?.formats[mine.format]}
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
  const { broken, onShown, onFailed } = useWhole(
    async () => wholePicture(await media.client.bytes(media.film, still.path, media.revision)),
    (load) => media.report(still.path, load, media.revision),
  );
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
    <>
      {broken && <p className="notice bad">{BROKEN}</p>}
      {/* A still wider than its column scrolls, and then takes focus to be moved by keyboard. */}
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
            crossOrigin="anonymous"
            src={url}
            alt={`${moment.id}, ${still.format}. ${moment.why}`}
            draggable={false}
            onLoad={onShown}
            onError={onFailed}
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
              if (box && start && Math.hypot(point.x - start.x, point.y - start.y) > 4)
                onBox?.(box);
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
    </>
  );
}

const FIELDS = [
  ["x", "Left"],
  ["y", "Top"],
  ["w", "Width"],
  ["h", "Height"],
] as const;

/** A note and its region. The four fields are how a keyboard marks what a mouse drags. */
function NoteForm(props: {
  title: string;
  /** The format's size; without it a note takes no region. */
  source: Size | undefined;
  value: OpenNote;
  onChange(value: OpenNote): void;
  onAdd(text: string, region: Box | undefined): void;
  onCancel(): void;
}) {
  const { title, source, value, onChange } = props;
  const region = source ? regionOf(value.fields) : undefined;
  const problem = region && source ? boxProblem(region, source) : undefined;
  const ready = /[\p{L}\p{N}\p{P}\p{S}]/u.test(value.text) && !problem;

  return (
    <form
      className="note-form"
      aria-label={title}
      onSubmit={(event) => {
        event.preventDefault();
        if (ready) props.onAdd(value.text.trim(), region);
      }}
      // Escape never throws words away; the button does.
      onKeyDown={(event) => event.key === "Escape" && !value.text.trim() && props.onCancel()}
    >
      <label>
        {title}
        <textarea
          id={NOTE_TEXT}
          rows={3}
          maxLength={TEXT_MAX}
          value={value.text}
          onChange={(event) => onChange({ ...value, text: event.target.value })}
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
                value={value.fields[key]}
                onChange={(event) =>
                  onChange({ ...value, fields: { ...value.fields, [key]: event.target.value } })
                }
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
