/**
 * One timeline under the picture: the ruler, the named scenes, the sound lanes and the notes, with
 * a white playhead over all of them. The playhead, the lanes' edge, the scene on screen and the
 * picture under the pointer are written to the page directly, so that playing renders nothing.
 */
import type { RoomTimeline } from "@framevise/spec";
import type { CSSProperties, PointerEvent as Pointed, ReactNode } from "react";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Icon } from "../ui/index.ts";
import { moment, words } from "../words.ts";
import { drawnAt, type Numbered, stacked, when } from "./notes.ts";
import { nearest, type Pictures } from "./pictures.ts";
import { SceneStrip, showPicture } from "./ScenePictures.tsx";
import { firstFrame, type Scene, sceneAt } from "./scenes.ts";
import type { Player } from "./transport.ts";
import { usePaint, useStanding } from "./use-transport.ts";

export interface Lane {
  key: string;
  label: string;
  peaks: readonly number[];
  /** A take that is not the one playing: it has no played edge. */
  dim?: boolean;
}

/** A part of the sound as the engine has drawn it. */
export const laneOf = ({ part, peaks }: RoomTimeline["lanes"][number]): Lane => ({
  ...{ key: part, label: words(part), peaks },
});

export type Sound =
  { say: string; lanes?: undefined } | { lanes: readonly Lane[]; say?: undefined };

export interface Pin extends Numbered {
  /** Seconds of the video. */
  from: number;
  to?: number;
  /** What it is, in its colour: his, being worked on, done, or only said. */
  tone?: "his" | "team" | "done" | "said";
  /** The comment that it is one of several places of: they are held together by a line. */
  tie?: string;
  /** Its words, for the box over the timeline and for who listens. */
  words?: string;
}

/** A part of a lane that a note is on. */
export interface Stretch {
  key: string;
  lane: string;
  from: number;
  to: number;
  tone?: Pin["tone"];
  /** It is the one he writes on: its ends can be moved. */
  open?: boolean;
  label: string;
}

/** Parts of the sound that are on or off; `onTrack` turns one. */
export interface Tracks {
  parts: ReadonlySet<string>;
  off: ReadonlySet<string>;
  onTrack(lane: string): void;
}

/** Something that a place of the film has more of. */
export interface PlaceChip {
  key: string;
  /** Seconds of the video. */
  from: number;
  count: number;
  label: string;
  on: boolean;
  onPress(): void;
}

/** How a scene of a film stands that is still being made. */
export interface Grown {
  state: string;
  /** The same in words, for who listens. */
  says: string;
  /** Another one each time the scene was made: its new pictures then come over the old ones. */
  stamp: string;
  /** Who is at it: he stands over the scene. */
  by?: ReactNode;
}

export function Timeline(props: {
  transport: Player;
  /**
   * What it is drawn of: a film in its scenes, a film of one piece, whose pictures run through, or
   * clips held side by side, which have a ruler and notes alone.
   */
  of?: "scenes" | "film" | "clips";
  /** Frames a second of the video on screen. */
  rate: number;
  /** Seconds of the film before the video's first frame: every time said is the film's. */
  offset: number;
  /** The video can be gone through frame by frame. */
  enabled: boolean;
  checking: boolean;
  scenes: readonly Scene[];
  /** Of a film that is still being made, how each scene stands. */
  grown?: ReadonlyMap<string, Grown> | undefined;
  /** The small pictures of the video on screen. */
  pictures: Pictures;
  sound: Sound;
  /** How many lanes' worth of room the sound has, whatever it turns out to be. */
  rows: number;
  folded: boolean;
  /** Keeps the row of notes while there is none in it, so that nothing around it moves. */
  holdsNotes?: boolean;
  /** Absent where the lanes always stand open. */
  onFold?: () => void;
  pins: readonly Pin[];
  selected: string | undefined;
  onPick(pin: Pin): void;
  /** A pin that stands for several notes was pressed: the first of them, and all. */
  onPickMany(first: Pin, all: readonly Pin[]): void;
  /** He pressed a scene, and is at its first picture. */
  onScene?: ((scene: Scene) => void) | undefined;
  /** The scene that he writes on. */
  about?: string | undefined;
  /** The parts of the sound that he can leave out, while the lanes are open. */
  tracks?: Tracks | undefined;
  /** Signs on the scenes that a place in them has versions; a press opens them. */
  chips?: readonly PlaceChip[] | undefined;
  /** The lane that he writes on, and what it says to him until he marks a part of it. */
  lit?: { lane: string; says: string | undefined } | undefined;
  /** What his notes and the fold are called here. */
  names?: { notes: string; lanes: string };
  /** Folded, the lanes are gone, not one line. */
  folds?: "whole";
  /** He marks a part of a lane with a drag on it, or moves an end of the one he writes on. */
  onStretch?: ((lane: string, from: number, to: number) => void) | undefined;
  stretches?: readonly Stretch[] | undefined;
  /** A press on a part of a lane that a note is on. */
  onPlayStretch?: ((stretch: Stretch) => void) | undefined;
}) {
  const { transport, of = "scenes", rate, offset, enabled, scenes, pictures, folded, pins } = props;
  const sheet = typeof pictures === "object" && "sheet" in pictures ? pictures.sheet : undefined;
  const why = typeof pictures === "object" && "why" in pictures ? pictures.why : undefined;
  const frames = useStanding(transport, (p) => p.frames);
  const total = enabled && frames > 0 ? frames / rate : 0;

  const root = useRef<HTMLElement>(null);
  const scrubber = useRef<HTMLInputElement>(null);
  const preview = useRef<HTMLDivElement>(null);
  usePaint(transport, ({ wanted, frames }) => {
    const section = root.current;
    const bar = scrubber.current;
    if (!section || !bar) return;
    const last = Math.max(frames - 1, 0);
    const at = enabled && frames > 0 ? wanted / frames : 0;
    bar.max = String(last);
    bar.value = String(enabled ? wanted : 0);
    const scene = enabled ? sceneAt(scenes, wanted / rate) : undefined;
    bar.setAttribute(
      "aria-valuetext",
      enabled
        ? `${moment(wanted / rate + offset)}, frame ${wanted} of ${last}${scene ? `, ${scene.name}` : ""}`
        : frames === 0
          ? "No picture"
          : props.checking
            ? "Checking the file"
            : "No frame numbers",
    );
    for (const element of section.querySelectorAll<HTMLElement>("[data-edge]")) {
      const by = element.dataset.edge;
      // The head moves right; the played part is uncovered while what is drawn in it stands still.
      const shift = by === "head" ? at : by === "played" ? at - 1 : 1 - at;
      element.style.transform = `translateX(${shift * 100}%)`;
    }
    const now = scene?.id;
    for (const element of section.querySelectorAll<HTMLElement>("[data-scene]")) {
      if (element.dataset.scene === now) element.setAttribute("aria-current", "true");
      else element.removeAttribute("aria-current");
    }
  });

  /** Where along the tracks the pointer is, from 0 to 1. */
  const along = (clientX: number) => {
    const box = root.current?.querySelector(".tl-over")?.getBoundingClientRect();
    return box?.width ? Math.min(Math.max((clientX - box.left) / box.width, 0), 1) : 0;
  };
  /** The frame the box is showing, and what it says of it; none while it is away. */
  const shown = useRef<{ frame: number; says: string | undefined }>(undefined);
  /** The box over the timeline: the nearest picture of the scene at a frame, its time and name. */
  const show = (frame: number, says?: string) => {
    const box = preview.current;
    const section = root.current;
    const over = section?.querySelector<HTMLElement>(".tl-over");
    const [picture, line, none] = box?.children ?? [];
    if (!box || !section || !over || !total || !line || !none) return;
    const at = Math.max(Math.min(frame, frames - 1), 0);
    shown.current = { frame: at, says };
    const seconds = at / rate;
    const scene = sceneAt(scenes, seconds);
    const index =
      sheet &&
      nearest(sheet.times, scene?.from ?? 0, scene ? scene.from + scene.dur : total, seconds);
    showPicture(picture as HTMLCanvasElement, sheet, index, () => {
      none.textContent = "This picture did not load.";
    });
    const about = says ?? scene?.name;
    line.textContent = `${moment(seconds + offset, 1)}${about ? `  ${about}` : ""}`;
    none.textContent =
      index !== undefined
        ? ""
        : (why ?? (sheet ? "No picture of this scene." : "The picture is still being made."));
    box.hidden = false;
    // Centred on its moment, and held inside the tracks at both ends. A decision standing beside
    // the film is not covered either.
    const track = over.getBoundingClientRect();
    const side = section.closest(".screening")?.querySelector(".side")?.getBoundingClientRect();
    const end = Math.min(
      over.offsetLeft + over.clientWidth,
      side && side.left > track.left
        ? side.left - section.getBoundingClientRect().left - CLEAR
        : Number.POSITIVE_INFINITY,
    );
    const middle = over.offsetLeft + (seconds / total) * over.clientWidth - box.offsetWidth / 2;
    box.style.transform = `translateX(${Math.max(Math.min(middle, end - box.offsetWidth), 0)}px)`;
  };
  const hide = useCallback(() => {
    shown.current = undefined;
    if (preview.current) preview.current.hidden = true;
  }, []);
  // A box that is up when the pictures arrive, or when another video does, says what is so now.
  useEffect(() => {
    if (shown.current === undefined) return;
    const { frame, says } = shown.current;
    if (frame < frames && total) show(frame, says);
    else hide();
  });
  // Escape puts the box away wherever the focus is, and does nothing else.
  useEffect(() => {
    const away = (event: KeyboardEvent) => {
      if (event.key === "Escape") hide();
    };
    addEventListener("keydown", away);
    return () => removeEventListener("keydown", away);
  }, [hide]);
  const press = useRef<{
    x: number;
    dragged: boolean;
    /** Of a drag on a lane: which one, and the second that stays while the other end moves. */
    marks?: { lane: string; stays: number };
  }>(undefined);
  /** The part of a lane under his hand, until he lets go. */
  const [drawing, setDrawing] = useState<Stretch>();
  const drawn = useRef(drawing);
  drawn.current = drawing;
  /** Stretches begin and end between two frames. */
  const secondAt = (clientX: number) => Math.round(along(clientX) * frames) / rate;
  /** Where he last pressed or let go: until the hand moves on, no box lies over what plays. */
  const still = useRef<{ x: number; y: number }>(undefined);
  const down = (event: Pointed<HTMLElement>) => {
    press.current = undefined;
    still.current = { x: event.clientX, y: event.clientY };
    if (props.onStretch) hide();
    const target = event.target as Element;
    const lane = target.closest<HTMLElement>("[data-lane]")?.dataset.lane;
    if (event.button === 0 && total && lane && props.onStretch) {
      const end = target.closest<HTMLElement>("[data-stays]")?.dataset.stays;
      if (end === undefined && target.closest(".lane-stretch")) return;
      const stays = end === undefined ? secondAt(event.clientX) : Number(end);
      press.current = { x: event.clientX, dragged: false, marks: { lane, stays } };
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      return;
    }
    // The ruler's slider drags by itself; a pin and the fold are only pressed.
    if (event.button !== 0 || !total || target.closest("input, .pin, .tl-chip, .lanes-fold"))
      return;
    const onScene = target.closest("[data-scene]") !== null;
    if (!onScene && !target.closest(".tl-track")) return;
    press.current = { x: event.clientX, dragged: false };
    if (onScene) return;
    press.current.dragged = true;
    event.currentTarget.setPointerCapture(event.pointerId);
    transport.go(Math.floor(along(event.clientX) * frames));
  };
  const move = (event: Pointed<HTMLElement>) => {
    const held = press.current;
    if (held?.marks && event.buttons & 1) {
      if (!held.dragged && Math.abs(event.clientX - held.x) < 4) return;
      held.dragged = true;
      const { lane, stays } = held.marks;
      const other = secondAt(event.clientX);
      const [from, to] = other < stays ? [other, stays] : [stays, other];
      setDrawing({ key: "drawing", lane, from, to, tone: "his", label: "" });
      show(Math.floor(other * rate), `${moment(to - from, 1)} long`);
      return;
    }
    const { current: at } = still;
    if (at && !held && Math.hypot(event.clientX - at.x, event.clientY - at.y) < 6) return;
    still.current = undefined;
    // With the button held the film itself follows the hand: no box lies over it, or costs memory.
    // Over the names there is no moment to show.
    const names = root.current?.querySelector(".tl-over")?.getBoundingClientRect().left ?? 0;
    const pin = (event.target as Element).closest<HTMLElement>(".pin");
    if (event.buttons & 1 || event.clientX < names) hide();
    // The frame a click here opens: a pin's own, else the one under the pointer.
    else if (pin) show(Math.round(Number(pin.dataset.from) * rate), pin.dataset.words);
    else {
      const on = event.target as Element;
      const says = on.closest(".lane-stretch")
        ? "Press to hear it"
        : props.onStretch && on.closest("[data-lane]")
          ? "Drag to mark the sound"
          : undefined;
      show(Math.floor(along(event.clientX) * frames), says);
    }
    if (!held || (event.buttons & 1) === 0) return;
    if (!held.dragged) {
      if (Math.abs(event.clientX - held.x) < 4) return;
      held.dragged = true;
      event.currentTarget.setPointerCapture(event.pointerId);
    }
    transport.go(Math.floor(along(event.clientX) * frames));
  };

  const up = (event: Pointed<HTMLElement>) => {
    const held = press.current;
    if (!held?.marks) return;
    const { lane } = held.marks;
    const made = drawn.current;
    press.current = undefined;
    still.current = { x: event.clientX, y: event.clientY };
    setDrawing(undefined);
    hide();
    // Without a drag a lane is as any track: it goes there.
    if (!held.dragged || !made) return transport.go(Math.floor(along(event.clientX) * frames));
    if (made.to - made.from >= SHORTEST) props.onStretch?.(lane, made.from, made.to);
  };

  const notes = useRef<HTMLDivElement>(null);
  /** The notes track's width, which says what pins would lie on each other. */
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const track = notes.current;
    if (!track) return;
    const size = new ResizeObserver(() => setWidth(track.clientWidth));
    size.observe(track);
    return () => size.disconnect();
  }, []);
  const ticks = useMemo(() => ruler(total, offset, width), [total, offset, width]);
  const percent = (seconds: number) => `${total ? (seconds / total) * 100 : 0}%`;
  // Stacked as drawn, so that a pin moved in from the end does not lie on its neighbour.
  const placed = pins.map((pin) => {
    const chars = Math.max(String(pin.number).length, String(pins.length).length + 1);
    return { pin, from: drawnAt(pin, { total, rate, width, chars }) };
  });

  return (
    <section
      ref={root}
      className="timeline"
      aria-label="Timeline"
      data-folded={folded ? "" : undefined}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={() => {
        press.current = undefined;
        setDrawing(undefined);
      }}
      onPointerLeave={hide}
    >
      <div className="tl-row tl-ruler">
        {props.onFold ? (
          <button
            type="button"
            className="quiet lanes-fold"
            title={`${folded ? "Open" : "Fold"} the sound lanes${props.names ? "" : " (L)"}`}
            aria-label="Sound lanes"
            aria-expanded={!folded}
            onClick={props.onFold}
          >
            <Icon name={folded ? "right" : "down"} />
            {props.names?.lanes ?? (
              <>
                Lanes <kbd>L</kbd>
              </>
            )}
          </button>
        ) : (
          <span />
        )}
        <div className="tl-track">
          {ticks.map(({ at, label }) => (
            <span key={at} className="tick" style={{ left: percent(at) }} aria-hidden="true">
              {label}
            </span>
          ))}
          <input
            ref={scrubber}
            type="range"
            className="scrubber"
            aria-label={`Position in the ${of === "clips" ? "clips" : "film"}, by frame`}
            min={0}
            step={1}
            defaultValue={0}
            disabled={!enabled}
            onChange={(event) => transport.go(Number(event.target.value))}
          />
        </div>
      </div>
      {of !== "clips" && (
        <div className="tl-row tl-scenes" data-of={of} data-grows={props.grown ? "" : undefined}>
          <span className="tl-name">
            <span>
              {of === "film" ? "Pictures" : "Scenes"}
              {why && (
                <span className="no-pictures" title={why}>
                  no pictures<span className="sr-only">. {why}</span>
                </span>
              )}
              {pictures === "coming" && <span className="sr-only">. Small pictures coming.</span>}
            </span>
          </span>
          <div className="tl-track">
            {total > 0 && scenes.length > 0 ? (
              <ul aria-label="Scenes">
                {scenes
                  .filter((scene) => scene.from < total)
                  .map((scene, i) => {
                    const grown = props.grown?.get(scene.id);
                    const name = scene.short ?? scene.name;
                    return (
                      <li
                        key={scene.id}
                        data-state={grown?.state}
                        style={{ left: percent(scene.from), width: percent(scene.dur) }}
                      >
                        {grown?.by && <span className="scene-by">{grown.by}</span>}
                        <button
                          type="button"
                          className="scene"
                          data-scene={scene.id}
                          data-about={props.about === scene.id ? "" : undefined}
                          // By the keyboard, what the pointer would show.
                          onFocus={(event) => {
                            if (event.target.matches(":focus-visible"))
                              show(firstFrame(scene, rate));
                          }}
                          onBlur={hide}
                          // Its box of the whole name opens towards the middle.
                          data-late={scene.from > total / 2 ? "" : undefined}
                          aria-label={`${scene.name}, at ${moment(scene.from + offset, 0)}${grown ? `. ${grown.says}` : ""}`}
                          onClick={(event) => {
                            // A drag that ended on a scene has already gone where it was left.
                            if (event.detail > 0 && press.current?.dragged) return;
                            transport.go(firstFrame(scene, rate));
                            if (!props.onScene) return;
                            props.onScene(scene);
                            // Pressed by hand, it leaves the keyboard to the player: Space plays.
                            if (event.detail > 0) event.currentTarget.blur();
                          }}
                        >
                          <SceneStrip
                            {...{ sheet, from: scene.from, dur: scene.dur }}
                            stamp={grown?.stamp}
                          />
                          {/* Its number, for where the name has no room. */}
                          <span
                            dir="auto"
                            data-number={i + 1}
                            style={{ "--letters": Math.max(name.length, 1) } as CSSProperties}
                          >
                            <b className="fits">{name}</b>
                          </span>
                        </button>
                      </li>
                    );
                  })}
              </ul>
            ) : of === "film" && total > 0 ? (
              <div className="film-strip">
                <SceneStrip sheet={sheet} from={0} dur={total} once />
              </div>
            ) : (
              <span className="plain" />
            )}
            {total > 0 &&
              props.chips
                ?.filter(({ from }) => from < total)
                .map((chip) => (
                  <button
                    key={chip.key}
                    type="button"
                    className="bare tl-chip"
                    style={{ left: `min(${percent(chip.from)}, 100% - 46px)` }}
                    aria-pressed={chip.on}
                    aria-label={chip.label}
                    title={`${chip.count} versions`}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={chip.onPress}
                  >
                    <Icon name="versions" />
                    {chip.count}
                  </button>
                ))}
          </div>
        </div>
      )}
      {of !== "clips" && !(folded && props.folds === "whole") && (
        <Lanes
          sound={props.sound}
          rows={props.rows}
          folded={folded}
          total={total}
          drawing={drawing}
          stretches={props.stretches ?? NONE}
          onPlay={props.onPlayStretch}
          marks={props.onStretch !== undefined}
          lit={props.lit?.lane}
          tracks={props.tracks}
          says={drawing ? undefined : props.lit?.says}
        />
      )}
      <div
        className="tl-row tl-notes"
        hidden={of !== "scenes" && pins.length === 0 && !props.holdsNotes}
      >
        <span className="tl-name">{props.names?.notes ?? "Notes"}</span>
        <div className="tl-track" ref={notes}>
          {tied(placed).map(({ key, from, to, tone }) => (
            <span
              key={key}
              className="pin-tie"
              data-tone={tone}
              aria-hidden="true"
              style={{ left: percent(from), width: percent(to - from) }}
            />
          ))}
          {stacked(placed, total, width).map((group) => {
            const [{ pin, from }, ...rest] = group as [(typeof placed)[0], ...typeof placed];
            const many = rest.length > 0;
            const to = many ? undefined : pin.to;
            const current = group.some(
              ({ pin }) =>
                props.selected !== undefined && (pin.tie ?? pin.note.id) === props.selected,
            );
            const tones = new Set(group.map((p) => p.pin.tone));
            // A pile has the colour of the one among them that is furthest from done.
            const tone = many ? (["his", "team", "said"] as const).find((t) => tones.has(t)) : null;
            return (
              <button
                key={pin.note.id}
                type="button"
                className="pin"
                data-span={to === undefined ? undefined : ""}
                data-count={many ? group.length : undefined}
                data-from={pin.from}
                data-tone={tone === null ? pin.tone : (tone ?? [...tones][0])}
                data-words={many ? `${group.length} notes` : pin.words}
                aria-current={current ? "true" : undefined}
                aria-label={
                  many
                    ? `${group.length} notes at ${moment(pin.from + offset)}, open in the list`
                    : `Note ${pin.number} at ${when(pin.note)}${pin.words ? `: ${pin.words}` : ""}`
                }
                style={{
                  left: percent(from),
                  ...(to === undefined ? {} : { width: percent(to - from) }),
                }}
                onClick={() =>
                  many
                    ? props.onPickMany(
                        pin,
                        group.map((one) => one.pin),
                      )
                    : props.onPick(pin)
                }
              >
                <span className="badge">{many ? `×${group.length}` : pin.number}</span>
              </button>
            );
          })}
        </div>
      </div>
      <div className="tl-over" aria-hidden="true">
        <div className="head-track" data-edge="head" hidden={!total}>
          <div className="playhead" />
        </div>
      </div>
      <div className="preview" ref={preview} aria-hidden="true" hidden>
        <canvas hidden />
        <span className="preview-at" />
        <span className="preview-none" />
      </div>
    </section>
  );
}

/** From the first to the last place of each comment that has several. */
function tied(placed: readonly { pin: Pin; from: number }[]) {
  const ties = new Map<string, { key: string; from: number; to: number; tone: Pin["tone"] }>();
  for (const { pin, from } of placed) {
    if (!pin.tie) continue;
    const had = ties.get(pin.tie);
    ties.set(pin.tie, {
      ...{ key: pin.tie, tone: pin.tone },
      ...{ from: Math.min(had?.from ?? from, from), to: Math.max(had?.to ?? from, from) },
    });
  }
  return [...ties.values()];
}

const NONE: readonly Stretch[] = [];
/** A shorter part of a lane is a hand that shook, seconds. */
const SHORTEST = 0.1;

/** The room the box leaves before the decision's column, px. */
const CLEAR = 8;

/** The room a time takes on the ruler, px: 0:05, and 0:05.5. */
const LABEL = 44;
const WIDE_LABEL = 56;

const STEPS = [0.5, 1, 2, 4, 5, 10, 20, 30, 60, 120, 300, 600];

/**
 * Times along the ruler, at most about a dozen and none over its neighbour on a track `width` wide:
 * `at` in seconds of the video, said in the film's time, `offset` later, and on its round numbers.
 */
export function ruler(total: number, offset = 0, width = 0): { at: number; label: string }[] {
  if (!(total > 0)) return [];
  const fits = (s: number) =>
    total / s <= 12 && (!width || (width * s) / total >= (s < 1 ? WIDE_LABEL : LABEL));
  const step = STEPS.find(fits) ?? Math.ceil(total / 12 / 600) * 600;
  const first = Math.ceil(offset / step - 1e-6) * step - offset;
  const times = Array.from(
    { length: Math.max(Math.ceil((total - first) / step - 1e-6), 0) },
    (_, i) => ({
      at: first + i * step,
      label: moment(first + i * step + offset, step < 1 ? 1 : 0),
    }),
  );
  // The end of the track would cut a time that has no room before it.
  const room = step < 1 ? WIDE_LABEL : LABEL;
  return times.filter(({ at }) => !width || ((total - at) / total) * width >= room);
}

/** More bars than this are thinner than a screen draws. */
const BARS = 400;

/** The loudest of each slice, as one path of bars over a box 100 high. */
export function bars(peaks: readonly number[]): { d: string; count: number } {
  const count = Math.min(peaks.length, BARS);
  let d = "";
  for (let i = 0; i < count; i++) {
    let loudest = 0;
    const end = Math.floor(((i + 1) * peaks.length) / count);
    for (let j = Math.floor((i * peaks.length) / count); j < end; j++) {
      loudest = Math.max(loudest, peaks[j] as number);
    }
    const high = Math.max(2, Math.round(loudest * 92));
    d += `M${i + 0.15} ${50 - high / 2}h.7v${high}h-.7z`;
  }
  return { d, count };
}

/** Several lanes as one line: the loudest of them at each place. */
export const together = (lanes: readonly Lane[]): number[] => {
  const length = Math.max(0, ...lanes.map((l) => l.peaks.length));
  return Array.from({ length }, (_, i) => Math.max(0, ...lanes.map((l) => l.peaks[i] ?? 0)));
};

/** Drawn twice, played and not played, and never again while the edge moves. */
const Wave = memo(function Wave({ peaks, dim }: { peaks: readonly number[]; dim: boolean }) {
  const { d, count } = useMemo(() => bars(peaks), [peaks]);
  const drawn = (
    <svg viewBox={`0 0 ${count || 1} 100`} preserveAspectRatio="none" aria-hidden="true">
      <path d={d} />
    </svg>
  );
  return (
    <>
      <div className="unplayed">{drawn}</div>
      {!dim && (
        <div className="played" data-edge="played">
          <div data-edge="held">{drawn}</div>
        </div>
      )}
    </>
  );
});

const Lanes = memo(
  function Lanes(props: {
    sound: Sound;
    rows: number;
    folded: boolean;
    total: number;
    stretches: readonly Stretch[];
    drawing: Stretch | undefined;
    onPlay: ((stretch: Stretch) => void) | undefined;
    marks: boolean;
    lit: string | undefined;
    tracks: Tracks | undefined;
    says: string | undefined;
  }) {
    const { sound, rows, folded, total, stretches, drawing, onPlay, marks, tracks } = props;
    const lanes = sound.lanes;
    const all = drawing ? [...stretches.filter(({ open }) => !open), drawing] : stretches;
    const on = (lane: string) => all.filter((one) => one.lane === lane && total > 0);
    const line = useMemo(
      () =>
        folded && lanes?.length
          ? [{ key: "all", label: "Sound", peaks: together(lanes.filter((l) => !l.dim)) }]
          : undefined,
      [folded, lanes],
    );
    const shown: readonly Lane[] | undefined = folded ? line : lanes;
    return (
      <div
        className="tl-lanes"
        // The room the lanes take is set before they are known, so nothing jumps when they come.
        style={{ "--rows": folded ? 1 : rows } as React.CSSProperties}
      >
        {shown?.length ? (
          shown.map((lane) => (
            <div
              key={lane.key}
              className="tl-row tl-lane"
              data-dim={lane.dim ? "" : undefined}
              data-lit={props.lit === lane.key ? "" : undefined}
              data-off={tracks?.off.has(lane.key) ? "" : undefined}
            >
              <span className="tl-name" title={lane.label}>
                <span className="lane-label">{lane.label}</span>
                {!folded && tracks?.parts.has(lane.key) && (
                  <button
                    type="button"
                    className="bare lane-on"
                    aria-pressed={!tracks.off.has(lane.key)}
                    aria-label={`Hear: ${lane.label}`}
                    title={`${tracks.off.has(lane.key) ? "Off. Press to hear it" : "On. Press to leave it out"}`}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => tracks.onTrack(lane.key)}
                  >
                    <Icon name={tracks.off.has(lane.key) ? "muted" : "sound"} />
                  </button>
                )}
              </span>
              <div className="tl-track" data-lane={marks ? lane.key : undefined}>
                <Wave peaks={lane.peaks} dim={lane.dim ?? false} />
                {props.lit === lane.key && props.says && (
                  <span className="lane-says" role="status">
                    {props.says}
                  </span>
                )}
                {on(lane.key).map((one) => (
                  <button
                    key={one.key}
                    type="button"
                    className="lane-stretch"
                    data-tone={one.tone}
                    data-open={one.open ? "" : undefined}
                    aria-label={one.label}
                    title={one.label}
                    style={{
                      left: `${(one.from / total) * 100}%`,
                      width: `${((one.to - one.from) / total) * 100}%`,
                    }}
                    onClick={() => onPlay?.(one)}
                  >
                    {one.open && (
                      <>
                        <i data-stays={one.to} />
                        <i data-stays={one.from} />
                      </>
                    )}
                  </button>
                ))}
              </div>
            </div>
          ))
        ) : (
          <div className="tl-row tl-lane">
            <span className="tl-name">Sound</span>
            <div className="tl-track">
              <p className="muted" role="status">
                {sound.say ?? "This video has no sound."}
              </p>
            </div>
          </div>
        )}
      </div>
    );
  },
  // Drawn again only when what they draw changes.
  (a, b) =>
    a.folded === b.folded &&
    a.rows === b.rows &&
    a.total === b.total &&
    a.marks === b.marks &&
    a.lit === b.lit &&
    a.tracks?.off === b.tracks?.off &&
    a.tracks?.parts === b.tracks?.parts &&
    a.says === b.says &&
    a.drawing === b.drawing &&
    a.stretches === b.stretches &&
    sameSound(a.sound, b.sound),
);

function sameSound(a: Sound, b: Sound): boolean {
  if (!a.lanes || !b.lanes) return a.say === b.say && a.lanes === b.lanes;
  return (
    a.lanes.length === b.lanes.length &&
    a.lanes.every((lane, i) => {
      const other = b.lanes[i] as Lane;
      return lane.key === other.key && lane.peaks === other.peaks && lane.dim === other.dim;
    })
  );
}
