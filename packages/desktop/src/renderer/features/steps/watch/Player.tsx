/**
 * The player of a step, the same for the look, the big moment and the film: the second, the keys and
 * the line of time with the scenes, the sound and his comments. All of it is the player of the old
 * reviews (shared/player), in the measure of the steps.
 */
import type { NamedScene, SoundLane } from "@framevise/spec";
import { useEffect, useMemo, useRef, useState } from "react";
import type { TimelineState } from "../../../shared/engine/use-timeline.ts";
import { Controls } from "../../../shared/player/Controls.tsx";
import { useFold } from "../../../shared/player/fold.ts";
import { KeyList, type KeyOf, playerKeys } from "../../../shared/player/KeyList.tsx";
import type { Pictures } from "../../../shared/player/pictures.ts";
import type { Scene } from "../../../shared/player/scenes.ts";
import {
  type Grown,
  laneOf,
  type Pin,
  type PlaceChip,
  type Sound,
  type Stretch,
  Timeline,
  type Tracks,
} from "../../../shared/player/Timeline.tsx";
import { useStanding } from "../../../shared/player/use-transport.ts";
import type { Stands } from "../compare/use-together.ts";
import { type Clips, type Item, ratioOf } from "../use-clips.tsx";
import { useFull } from "./use-full.ts";
import { usePlayingMark } from "./use-playing.ts";

const ASKS = "Drag over the part you mean";
const NAMES = { notes: "Yours", lanes: "Sound" };
/** An upright film keeps its height for the picture, and so does a low window. */
const LOW = "(max-height: 799px)";

export const scenesFrom = (scenes: readonly NamedScene[] | undefined): Scene[] =>
  (scenes ?? []).map(({ title, name, from, to }, i) => ({
    ...{ id: `scene-${i + 1}`, name: title, short: name, from, dur: to - from },
  }));

function soundOf(lanes: TimelineState | undefined): Sound {
  if (!lanes || lanes === "making") return { say: "The sound is being drawn." };
  return "why" in lanes ? { say: lanes.why } : { lanes: lanes.timeline.lanes.map(laneOf) };
}

/** Keys that do something here beside those of the player. */
export interface More {
  /** There is a round before to look at. */
  rounds?: boolean;
  /** There are frames to go through. */
  frames?: boolean;
}

export function Player(props: {
  clips: Clips;
  item: Item | undefined;
  /** What it plays. */
  name: string;
  scenes: readonly Scene[];
  /** Of a film that is still being made, how each scene stands. */
  grown?: ReadonlyMap<string, Grown> | undefined;
  lanes: TimelineState | undefined;
  pictures: Pictures;
  pins?: readonly Pin[];
  selected?: string | undefined;
  onPin?: (pin: Pin) => void;
  /** Several of his comments lie on one second: he wants to read them. */
  onPins?: ((pins: readonly Pin[]) => void) | undefined;
  stretches?: readonly Stretch[];
  /** He marks a part of the sound; absent where he cannot write. */
  onStretch?: ((part: SoundLane, range: readonly [number, number]) => void) | undefined;
  onPlayStretch?: (stretch: Stretch) => void;
  /** The sound that he writes on: its lane is lit, and says how to mark a part of it. */
  asks?: { lane: SoundLane; says: boolean } | undefined;
  keys?: More;
  /** What plays in the place of the film. */
  stands?: Stands | undefined;
  chips?: readonly PlaceChip[] | undefined;
  onScene?: ((scene: Scene) => void) | undefined;
  tracks?: Tracks | undefined;
  /** The scene that he writes on. */
  about?: string | undefined;
  /** One row, with play, the line and the time: the room is the picture's. */
  thin?: boolean;
}) {
  const { clips, item, name, scenes, lanes, pictures, pins = [], stretches } = props;
  const { stands } = props;
  const { rate } = clips;
  const group = stands?.transport ?? clips.group;
  const ready = stands?.ready ?? clips.ready;
  const playing = useStanding(group, (p) => p.playing);
  usePlayingMark(playing);
  const upright = ratioOf(item) < 1;
  const [folded, fold] = useFold(
    upright ? "steps-upright" : "steps-wide",
    true,
    upright ? "all" : LOW,
  );
  const lane = props.asks?.lane;
  const shut = folded.lanes;
  // biome-ignore lint/correctness/useExhaustiveDependencies: once as he takes a sound; he may fold it
  useEffect(() => {
    if (lane && shut) fold("lanes");
  }, [lane]);
  const full = useFull();
  const sound = useMemo(() => soundOf(lanes), [lanes]);
  const still = item?.media?.sound === false;
  const silent = stands ? stands.silent : still;
  const pin = props.onPin ?? (() => {});
  return (
    <section
      className="player"
      aria-label={name}
      data-upright={upright ? "" : undefined}
      data-thin={props.thin ? "" : undefined}
    >
      <Controls
        transport={group}
        fps={rate}
        offset={0}
        numbered={stands ? ready : clips.numbered}
        checking={clips.checking}
        muted={stands ? !stands.loud : clips.heard === undefined}
        onMute={() => (stands ? stands.onMute() : item && clips.onHear(clips.heard ?? item))}
        silent={silent}
        disabled={!ready}
        letters={false}
        room={{ scenes, full, more: <Help scenes={scenes.length > 1} {...props.keys} /> }}
      />
      <Timeline
        transport={group}
        of={scenes.length > 0 ? "scenes" : "film"}
        rate={rate}
        offset={0}
        enabled={clips.ready}
        checking={clips.checking}
        {...{ scenes, pictures, sound, pins, stretches }}
        grown={props.grown}
        rows={sound.lanes ? Math.max(1, sound.lanes.length) : 1}
        folded={folded.lanes || still}
        {...(still ? {} : { onFold: () => fold("lanes") })}
        folds="whole"
        holdsNotes
        names={NAMES}
        selected={props.selected}
        chips={props.chips}
        onScene={props.onScene}
        tracks={props.tracks}
        about={props.about}
        lit={props.asks && { lane: props.asks.lane, says: props.asks.says ? ASKS : undefined }}
        onPick={pin}
        onPickMany={(first, all) => {
          group.go(Math.floor(first.from * rate + 1e-3));
          props.onPins?.(all);
        }}
        onStretch={
          props.onStretch &&
          ((lane, from, to) => props.onStretch?.(lane as SoundLane, [exact(from), exact(to)]))
        }
        onPlayStretch={props.onPlayStretch}
      />
    </section>
  );
}

const exact = (seconds: number) => Math.round(seconds * 1000) / 1000;

/** The keys, behind a question mark: a press on it, or the key itself. */
function Help(props: More & { scenes: boolean }) {
  const [open, setOpen] = useState(false);
  const all = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      const { target } = event;
      if (target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement) {
        if (target.type !== "range") return;
      }
      if (event.key === "?") setOpen((was) => !was);
      else if (event.key === "Escape" && all.current?.dataset.open !== undefined) setOpen(false);
      else return;
      event.preventDefault();
      event.stopPropagation();
    };
    const press = (event: PointerEvent) => {
      if (!all.current?.contains(event.target as Node)) setOpen(false);
    };
    addEventListener("keydown", key, true);
    addEventListener("pointerdown", press);
    return () => {
      removeEventListener("keydown", key, true);
      removeEventListener("pointerdown", press);
    };
  }, []);
  const keys: KeyOf[] = [
    ...playerKeys(true),
    ...(props.scenes ? ([[["↑", "↓"], "scene before, next scene"]] satisfies KeyOf[]) : []),
    ...(props.rounds ? ([[["0"], "the other round"]] satisfies KeyOf[]) : []),
    ...(props.frames ? ([[["Return"], "in Frames: write about it"]] satisfies KeyOf[]) : []),
    [["Any letter"], "writes a comment"],
  ];
  return (
    <div ref={all} className="player-help" data-open={open ? "" : undefined}>
      {open && (
        <div className="player-keys">
          <KeyList keys={keys} />
        </div>
      )}
      <button
        type="button"
        title="The keys (?)"
        aria-label="The keys"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        ?
      </button>
    </div>
  );
}
