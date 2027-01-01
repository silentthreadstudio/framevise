/**
 * The other view of a clip: all of its frames, one behind another. The one under the pointer comes
 * out and says its second, the arrow keys go frame by frame, and a press picks one to write about.
 */
import { type PointerEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Pictures } from "../../../shared/player/pictures.ts";
import type { Scene } from "../../../shared/player/scenes.ts";
import { usePaint, useStanding } from "../../../shared/player/use-transport.ts";
import type { Mark } from "../../../shared/review/draft.ts";
import type { Source } from "../../../shared/review/Files.tsx";
import { moment } from "../../../shared/words.ts";
import { fileOf } from "../files.ts";
import { type Clips, type Item, REST_AT } from "../use-clips.tsx";
import { choicesOf, EVERY, type Every, nextStop, stopAt, stopsOf } from "./every.ts";
import { createFan, type FanView } from "./fan.ts";
import { Grid } from "./Grid.tsx";

export type Way = "video" | "frames";

const still = () =>
  typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Nothing is asked for before this many points, so that a press does not move what he pressed. */
const SHAKES = 7;

export interface FramesProps {
  clips: Clips;
  item: Item;
  source: Source;
  pictures: Pictures;
  open: boolean;
  /** The seconds he has written about. */
  picked: readonly number[];
  /** Which of them stand there. */
  every?: Every | undefined;
  scenes?: readonly Scene[] | undefined;
  /** He takes the frame he is at to write about; absent where nothing can be written. */
  onPick?: (() => void) | undefined;
  onShut(): void;
}

export function Frames(props: FramesProps) {
  const { clips, item, source, pictures, open, picked, onPick, onShut } = props;
  const { group } = clips;
  const clip = clips.clipOf(item);
  const plain = useStill();
  /** Nothing of it is there before he first asks for it. */
  const [begun, setBegun] = useState(false);
  const host = useRef<HTMLDivElement>(null);
  const label = useRef<HTMLSpanElement>(null);
  const fan = useRef<FanView>(undefined);
  /** Those of the clip before, while they stand open: they go as the new ones are there. */
  const before = useRef<FanView>(undefined);
  /** The place he went to himself with the pointer: the others stay where they stand. */
  const own = useRef<number>(undefined);
  const at = useRef({ focus: 0, at: 0, fine: false });
  const pressed = useRef<{ x: number; y: number }>(undefined);
  const frames = clip?.frames ?? 0;
  const rate = clip?.rate ?? 30;
  const toGroup = (frame: number) => Math.ceil((frame / rate) * group.rate() - 1e-3);
  const toClip = (frame: number) =>
    Math.min(Math.max(0, frames - 1), Math.floor((frame / group.rate()) * rate + 1e-3));
  const { every = "all", scenes } = props;
  const stops = useMemo(
    () => stopsOf(every, { frames, rate, scenes }),
    [every, frames, rate, scenes],
  );
  const cardAt = (frame: number) =>
    stops ? stopAt(stops, frame, { rate, scenes: every === "scenes" ? scenes : undefined }) : frame;
  const latest = useRef({ picked, open, stops });
  latest.current = { picked, open, stops };

  const give = useCallback(() => {
    fan.current?.set({
      ...at.current,
      open: latest.current.open,
      stops: latest.current.stops,
      picked: latest.current.picked.map((second) => Math.floor(second * rate + 1e-3)),
    });
  }, [rate]);

  useEffect(() => {
    if (open) setBegun(true);
  }, [open]);

  const url = source.client.mediaUrl(source.film, item.path, source.revision);
  const bytes = fileOf(item.files, item.path).bytes;
  const { client, film, revision } = source;
  const live = useRef({ clips, item });
  live.current = { clips, item };

  // biome-ignore lint/correctness/useExhaustiveDependencies: one for each clip
  useEffect(() => {
    const stage = host.current;
    const says = label.current;
    const leave = () => {
      const old = before.current;
      before.current = undefined;
      old?.close();
    };
    if (!begun || plain || !stage || !says || frames < 2) return leave();
    const picture = () =>
      stage.parentElement?.querySelector<HTMLElement>(".see-one[data-on] .frame") ?? stage;
    const colour = (name: string) => {
      const hex = getComputedStyle(stage).getPropertyValue(name).trim();
      return [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16) / 255) as [
        number,
        number,
        number,
      ];
    };
    const made = createFan({
      host: stage,
      label: says,
      clip: {
        ...{ frames, rate, size: bytes, src: url },
        read: (from, to) => client.bytes(film, item.path, revision, [from, to]),
      },
      rect: () => {
        const [a, b] = [stage.getBoundingClientRect(), picture().getBoundingClientRect()];
        return { x: b.x - a.x, y: b.y - a.y, w: b.width, h: b.height };
      },
      seen: () => {
        const rest = picture().querySelector<HTMLVideoElement>("video.rest-frame");
        const video = live.current.clips.clipOf(live.current.item)?.video;
        return rest ?? (video instanceof HTMLVideoElement ? video : undefined);
      },
      plays: () => {
        const { playing, shown } = group.current();
        return playing && shown !== undefined;
      },
      landed: () => {
        const { shown, wanted, playing } = group.current();
        return playing || shown === wanted;
      },
      onCover: (covers) => {
        const page = stage.parentElement;
        if (covers) leave();
        if (!page) return;
        if (covers) page.dataset.frames = "";
        else delete page.dataset.frames;
      },
      stands: before.current !== undefined,
      colours: { face: colour("--play-top"), picked: colour("--owner") },
      round: Number.parseFloat(getComputedStyle(picture()).borderTopLeftRadius) || 0,
    });
    fan.current = made;
    give();
    return () => {
      fan.current = undefined;
      leave();
      if (latest.current.open) before.current = made;
      else made?.close();
    };
  }, [begun, plain, url, frames, rate, bytes]);
  useEffect(() => () => before.current?.close(), []);

  // The clip waits while he looks at its frames.
  const opens = open && frames > 1;
  // biome-ignore lint/correctness/useExhaustiveDependencies: when he opens or shuts them
  useEffect(() => {
    if (!opens) return;
    const { clips, item } = live.current;
    const seconds = item.media?.seconds;
    // What he sees before he played it is no beginning: the frames come out of what he sees.
    if (clips.rest(item) && seconds) {
      group.go(Math.floor(seconds * REST_AT * group.rate()));
    }
    clips.wake();
    group.look(true);
    const now = cardAt(toClip(group.current().wanted));
    at.current = { focus: now, at: now, fine: false };
    own.current = group.current().wanted;
    give();
    if (!document.activeElement?.closest("textarea")) {
      host.current?.focus({ preventScroll: true });
    }
    return () => {
      group.look(false);
      give();
    };
  }, [opens, group, give]);

  // Play goes back to the video and on from the frame he is at.
  const playing = useStanding(group, (p) => p.playing);
  const shut = useRef(onShut);
  shut.current = onShut;
  useEffect(() => {
    if (playing && latest.current.open) shut.current();
  }, [playing]);

  // The line of time, the keys and a comment move him too: then all of them come along.
  // biome-ignore lint/correctness/useExhaustiveDependencies: follows the group while they stand open
  useEffect(() => {
    if (!opens) return;
    return group.subscribe(() => {
      const { wanted, playing } = group.current();
      if (playing || wanted === own.current) return;
      const focus = cardAt(toClip(wanted));
      const by = Math.abs(focus - at.current.focus);
      at.current = { focus, at: focus, fine: by <= 2 && by > 0 };
      own.current = wanted;
      give();
    });
  }, [opens, group, give, stops]);
  // Another choice: he is at the card of the scene or the second he was in.
  const had = useRef(stops);
  // biome-ignore lint/correctness/useExhaustiveDependencies: as he chooses
  useEffect(() => {
    if (had.current === stops) return;
    had.current = stops;
    if (opens) settle(cardAt(toClip(group.current().wanted)));
  }, [stops, opens]);
  // With some of them alone the arrow keys go from one to the next.
  // biome-ignore lint/correctness/useExhaustiveDependencies: one listener for each choice
  useEffect(() => {
    if (!opens || !stops) return;
    const key = (event: KeyboardEvent) => {
      const by = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : undefined;
      if (!by || event.metaKey || event.ctrlKey || event.altKey) return;
      const on = event.target as HTMLElement;
      if (on.closest("textarea, select, [role=menu], .frame-area")) return;
      event.preventDefault();
      event.stopPropagation();
      const next = nextStop(stops, toClip(group.current().wanted), by);
      if (next !== undefined) settle(next);
    };
    addEventListener("keydown", key, true);
    return () => removeEventListener("keydown", key, true);
  }, [opens, stops]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: when he picks another
  useEffect(() => give(), [picked.join(), give]);

  // The small pictures stand in for the sharp ones until those are decoded.
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new clip has a new stage for them
  useEffect(() => {
    if (!begun || typeof pictures !== "object" || !("sheet" in pictures)) return;
    let gone = false;
    createImageBitmap(pictures.sheet.data).then(
      (image) => {
        if (!gone) fan.current?.sheet(pictures.sheet, image);
        image.close();
      },
      () => {},
    );
    return () => {
      gone = true;
    };
  }, [begun, pictures, url, frames, rate]);

  usePaint(group, ({ wanted }) => {
    const card = cardAt(toClip(wanted));
    const second = stops ? card / rate : wanted / group.rate();
    const scene = every === "scenes" ? scenes?.find((one) => within(one, second)) : undefined;
    if (label.current) {
      label.current.textContent = `${scene ? `${scene.name}  ` : ""}${moment(second, 1)}`;
    }
    host.current?.setAttribute("aria-valuenow", String(wanted));
    host.current?.setAttribute("aria-valuetext", moment(second, 1));
  });

  const point = (focus: number) => {
    if (focus === at.current.focus) return;
    at.current = { ...at.current, focus, fine: false };
    own.current = toGroup(focus);
    group.go(own.current);
    give();
  };
  const settle = (focus: number) => {
    at.current = { ...at.current, focus, at: focus };
    own.current = toGroup(focus);
    group.go(own.current);
    give();
  };
  const move = (event: PointerEvent<HTMLElement>) => {
    const { left } = event.currentTarget.getBoundingClientRect();
    const from = pressed.current;
    if (from && Math.hypot(event.clientX - from.x, event.clientY - from.y) < SHAKES) return;
    pressed.current = undefined;
    const frame = fan.current?.under(event.clientX - left);
    if (frame !== undefined) point(frame);
  };
  // Two fingers go through time.
  // biome-ignore lint/correctness/useExhaustiveDependencies: one listener while they stand open
  useEffect(() => {
    const stage = host.current;
    if (!opens || !stage) return;
    let rest = 0;
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      if (event.ctrlKey) return;
      const by = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
      rest += by * (fan.current?.density() ?? 1) * 0.6;
      const whole = Math.trunc(rest);
      if (!whole) return;
      rest -= whole;
      if (stops) {
        const place = stops.indexOf(at.current.at) + whole;
        const next = stops[Math.min(stops.length - 1, Math.max(0, place))];
        return next === undefined ? undefined : settle(next);
      }
      settle(Math.min(frames - 1, Math.max(0, at.current.at + whole)));
    };
    stage.addEventListener("wheel", wheel, { passive: false });
    return () => stage.removeEventListener("wheel", wheel);
  }, [opens, frames, rate, stops]);

  if (!begun) return null;
  if (plain) {
    return open ? (
      <Grid {...props} stops={stops} frames={frames} rate={rate} url={url} bytes={bytes} />
    ) : null;
  }
  return (
    <div
      ref={host}
      className="fan"
      data-open={open ? "" : undefined}
      role="slider"
      tabIndex={open ? 0 : -1}
      aria-hidden={!open}
      aria-label="Frames. The arrow keys go frame by frame."
      aria-valuemin={0}
      aria-valuemax={Math.max(0, group.current().frames - 1)}
      aria-valuenow={0}
      onPointerMove={open ? move : undefined}
      onPointerLeave={() => {
        pressed.current = undefined;
        if (open) point(at.current.at);
      }}
      onClick={(event) => {
        if (!open) return;
        pressed.current = { x: event.clientX, y: event.clientY };
        settle(at.current.focus);
        onPick?.();
      }}
      onDoubleClick={onShut}
      onKeyDown={(event) => {
        if (event.key === "Enter" && onPick) {
          event.preventDefault();
          if (stops) settle(at.current.focus);
          onPick();
        } else if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          onShut();
        }
      }}
    >
      <span ref={label} className="fan-second" />
    </div>
  );
}

const within = ({ from, dur }: Scene, second: number) =>
  second >= from - 1e-3 && second < from + dur - 1e-3;

/** Which frames stand there, beside Video and Frames while they are open. */
export function Which(props: {
  every: Every;
  onEvery(every: Every): void;
  clips: Clips;
  item: Item | undefined;
  scenes?: readonly Scene[] | undefined;
}) {
  const clip = props.item && props.clips.clipOf(props.item);
  const all = clip ? choicesOf({ ...clip, scenes: props.scenes }) : [];
  if (all.length < 2) return null;
  return (
    <fieldset className="stage-ways which">
      <legend className="sr-only">Which frames</legend>
      {all.map((one) => (
        <button
          key={one}
          type="button"
          className="bare"
          aria-pressed={props.every === one}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => props.onEvery(one)}
        >
          {EVERY[one]}
        </button>
      ))}
    </fieldset>
  );
}

/** The second his comment is on. Before his first word it goes along with him, and marks none he left. */
export function usePicked(writing: Mark | undefined, { group }: Clips): readonly number[] {
  const { time, text = "", region, also } = writing ?? {};
  const kept = Boolean(text.trim() || region || also);
  const there = useStanding(
    group,
    ({ wanted }) => time !== undefined && Math.abs(wanted / group.rate() - time) < 0.05,
  );
  return time !== undefined && (kept || there) ? [time] : NONE;
}
const NONE: readonly number[] = [];

export function useStill(): boolean {
  const [plain, setPlain] = useState(still);
  useEffect(() => {
    const query = matchMedia("(prefers-reduced-motion: reduce)");
    const change = () => setPlain(query.matches);
    query.addEventListener("change", change);
    return () => query.removeEventListener("change", change);
  }, []);
  return plain;
}

/** Video or Frames, at the top left of what is seen. */
export function Ways(props: {
  way: Way;
  onWay(way: Way): void;
  disabled?: boolean;
  /** More ways, only where there is something to see in them. */
  more?: readonly { label: string; on: boolean; onPress(): void }[] | undefined;
}) {
  const { more = [] } = props;
  const other = more.some(({ on }) => on);
  return (
    <fieldset className="stage-ways">
      <legend className="sr-only">What you see</legend>
      {(["video", "frames"] as const).map((one) => (
        <button
          key={one}
          type="button"
          className="bare"
          aria-pressed={props.way === one && !other}
          disabled={props.disabled}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => props.onWay(one)}
        >
          {one === "video" ? "Video" : "Frames"}
        </button>
      ))}
      {more.map((more) => (
        <button
          key={more.label}
          type="button"
          className="bare"
          aria-pressed={more.on}
          onMouseDown={(event) => event.preventDefault()}
          onClick={more.onPress}
        >
          {more.label}
        </button>
      ))}
    </fieldset>
  );
}
