/**
 * The styleframes: each moment of the plan in each format. Stills show fitted to the window, to be
 * compared, or at true pixels (one still pixel on one screen pixel). A region dragged on one becomes
 * a note.
 */
import type { Box, ExcusedArea, FormatId, Note, RoomMoment } from "@framevise/spec";
import { type CSSProperties, useEffect, useRef } from "react";
import type { DraftNote, OpenNote } from "../../shared/review/draft.ts";
import type { Source } from "../../shared/review/Files.tsx";
import type { FilmShape } from "../../shared/review/film-json.ts";
import { count, noteWords } from "../../shared/review/model.ts";
import { Button, Segmented } from "../../shared/ui/index.ts";
import { clock, formatName } from "../../shared/words.ts";
import { focusNote, NoteForm, regionOf } from "./NoteForm.tsx";
import { Still } from "./Still.tsx";

export type Scale = "true" | "fit";

export interface StyleframesProps {
  moments: readonly RoomMoment[];
  formats: readonly FormatId[];
  shape: FilmShape | undefined;
  /** Where small text is not checked, to be outlined on the stills it is up in. */
  areas?: readonly ExcusedArea[] | undefined;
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
  /** The picture on screen. The others are loaded and wait, out of sight. */
  selected: string | undefined;
  onSelect(moment: string): void;
  seen: ReadonlySet<string>;
  /** Absent once the gate takes no more notes. */
  onNote?: (note: Omit<DraftNote, "key">) => void;
}

export const momentId = (moment: string) => `moment-${moment}`;

export function filmTime(shape: FilmShape | undefined, moment: RoomMoment): number | undefined {
  const start = shape?.starts[moment.beat];
  return start === undefined ? undefined : Math.round((start + moment.t) * 1000) / 1000;
}

export function Styleframes(props: StyleframesProps) {
  const { moments, formats, shape, scale, onScale, selected, onSelect } = props;
  useStripKeys(moments, selected, onSelect);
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
          shown={moment.id === selected}
          time={filmTime(shape, moment)}
        />
      ))}
      {moments.length > 1 && <Strip {...props} />}
    </div>
  );
}

/** Left and Right move along the strip from anywhere that does not use them itself. */
function useStripKeys(
  moments: readonly RoomMoment[],
  selected: string | undefined,
  onSelect: (moment: string) => void,
) {
  const held = useRef({ moments, selected, onSelect });
  held.current = { moments, selected, onSelect };
  useEffect(() => {
    const press = (event: KeyboardEvent) => {
      const { moments, selected, onSelect } = held.current;
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.shiftKey) return;
      const target = event.target as HTMLElement;
      if (target.closest("textarea, input, select, video, .still-scroll[tabindex], [inert]"))
        return;
      const strip = target.closest(".strip");
      const at = moments.findIndex((moment) => moment.id === selected);
      const to =
        event.key === "ArrowLeft"
          ? at - 1
          : event.key === "ArrowRight"
            ? at + 1
            : // Home and End scroll the page, unless the strip holds the focus.
              strip && event.key === "Home"
              ? 0
              : strip && event.key === "End"
                ? moments.length - 1
                : undefined;
      const next = to === undefined ? undefined : moments[to];
      if (!next) return;
      event.preventDefault();
      onSelect(next.id);
      if (strip) document.getElementById(stripId(next.id))?.focus();
    };
    window.addEventListener("keydown", press);
    return () => window.removeEventListener("keydown", press);
  }, []);
}

const stripId = (moment: string) => `strip-${moment}`;

function Strip(props: StyleframesProps) {
  const { moments, formats, shape, files, selected, onSelect, seen, drafts } = props;
  const strip = useRef<HTMLElement>(null);
  // The picture on screen is in view along the strip, wherever it was moved from. Only the
  // strip scrolls, never the page.
  useEffect(() => {
    const box = strip.current;
    const one = selected ? document.getElementById(stripId(selected)) : null;
    if (!box || !one) return;
    const left = one.offsetLeft;
    const right = left + one.offsetWidth;
    if (left < box.scrollLeft) box.scrollLeft = left - 4;
    else if (right > box.scrollLeft + box.clientWidth) box.scrollLeft = right - box.clientWidth + 4;
  }, [selected]);
  return (
    <nav ref={strip} className="strip" aria-label="Pictures, moved with Left and Right">
      {moments.map((moment, i) => {
        const still = moment.stills.find((s) => s.format === formats[0]) ?? moment.stills[0];
        const time = filmTime(shape, moment);
        const noted = drafts.some((d) => d.moment === moment.id);
        const current = moment.id === selected;
        return (
          <button
            key={moment.id}
            id={stripId(moment.id)}
            type="button"
            className="strip-one"
            aria-current={current ? "true" : undefined}
            tabIndex={current ? 0 : -1}
            onClick={() => onSelect(moment.id)}
          >
            <span
              className="strip-thumb"
              // The film's shape, so that no dark edge stands beside the picture.
              style={still ? { aspectRatio: `${still.width} / ${still.height}` } : undefined}
            >
              {still && (
                <img
                  crossOrigin="anonymous"
                  src={files.client.mediaUrl(files.film, still.path, files.revision)}
                  alt=""
                  onError={(event) => {
                    event.currentTarget.style.visibility = "hidden";
                  }}
                />
              )}
            </span>
            <span className="strip-name">
              Picture {i + 1}
              {time !== undefined && <span className="muted"> · {clock(time)}</span>}
            </span>
            <span className="strip-state">
              {noted ? (
                <span className="strip-noted">Your note</span>
              ) : (
                <span className="muted">{seen.has(moment.id) ? "Seen" : "Not seen yet"}</span>
              )}
            </span>
            <span className="sr-only">{moment.why}</span>
          </button>
        );
      })}
    </nav>
  );
}

const fieldsOf = (box: Box | undefined): OpenNote["fields"] => ({
  x: box ? String(box.x) : "",
  y: box ? String(box.y) : "",
  w: box ? String(box.w) : "",
  h: box ? String(box.h) : "",
});

function Moment(
  props: StyleframesProps & {
    moment: RoomMoment;
    number: number;
    time: number | undefined;
    shown: boolean;
  },
) {
  const {
    moment,
    number,
    time,
    shown,
    onSelect,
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
    } else {
      // The open note is on another picture: show it, so the focus has somewhere to go.
      onSelect(open.moment);
    }
    requestAnimationFrame(focusNote);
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
      hidden={!shown}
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
                ? [
                    {
                      key: id,
                      box: where.region,
                      old: true,
                      text: noteWords(text, props.moments).text,
                    },
                  ]
                : [],
            ),
            ...drafts
              .filter((d) => d.moment === moment.id && d.format === format)
              .flatMap((d) =>
                d.region ? [{ key: d.key, box: d.region, old: false, text: d.text }] : [],
              ),
          ];
          const outlined = (props.areas ?? [])
            .filter((a) => a.format === format && a.moments?.includes(moment.id))
            .map((a) => a.box);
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
                areas={outlined}
                {...(onNote && shape ? { onBox: (box: Box) => begin(format, box) } : {})}
                {...(mine?.format === format && drawing ? { drawing } : {})}
                media={files}
              />
              {outlined.length > 0 && (
                <p className="muted">Outlined: small text in there was not checked.</p>
              )}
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
