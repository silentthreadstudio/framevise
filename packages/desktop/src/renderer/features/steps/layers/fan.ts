/**
 * The frames as they move: out of the picture he sees, one behind another through the stage, the one
 * he points at turned to him, and back into the picture. Nothing is drawn while nothing moves, and
 * nothing is decoded that does not stand on the stage.
 */
import { placeOf, type Sheet } from "../../../shared/player/pictures.ts";
import { placeAmong } from "./every.ts";
import { type Card, cards, type Fan, follow, placed, type Spring, under } from "./layout.ts";
import { createPaint, DEPTH, EYE, type Held, type Pose } from "./paint.ts";
import { type Of, openSource, type Picture } from "./source.ts";

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface FanState {
  /** They stand open, or are on their way back into the picture. */
  open: boolean;
  /** The frame that faces him, and the one the others stand around. */
  focus: number;
  at: number;
  /** He goes frame by frame. */
  fine: boolean;
  /** Those he has picked. */
  picked: readonly number[];
  /** Only these stand there, each as far from the next; without it all of them do. */
  stops?: readonly number[] | undefined;
}

export interface FanOf {
  /** Fills the stage. */
  host: HTMLElement;
  clip: Omit<Of, "give">;
  /** Where the picture stands on the stage. */
  rect(): Rect;
  /** What stands in the picture now: the frames come out of it and go back into it. */
  seen(): HTMLVideoElement | undefined;
  /** The clip plays already while they go back. */
  plays(): boolean;
  /** The picture under them shows the frame they went back into. */
  landed(): boolean;
  /** Says the second of the frame that faces him. */
  label: HTMLElement;
  /** They cover the picture from here on, or have gone back into it. */
  onCover(covers: boolean): void;
  /** Those of the clip before stand open still: these take their place as they stand. */
  stands?: boolean;
  colours: { face: readonly [number, number, number]; picked: readonly [number, number, number] };
  round: number;
}

export interface FanView {
  set(state: FanState): void;
  sheet(sheet: Sheet, image: ImageBitmap): void;
  /** The frame that stands at a place across the stage. */
  under(x: number): number | undefined;
  /** How many frames lie between two points beside each other, where he is. */
  density(): number;
  close(): void;
}

/** So many of the frames lie as close as they come, in seconds; and going one by one. */
const CLOSE = 0.12;
const FINE = 1.15;
/** The same for chosen ones, in cards; so few of them have room beside each other. */
const CLOSE_CARDS = 4;
const FEW = 14;
const TURN = (46 * Math.PI) / 180;
/** So many pictures are kept, at half the size of the one that faces him. */
const KEPT = 84;
/** A picture that is there takes the place of the small one within this, in seconds. */
const SHARPENS = 0.14;
/** What the choices over them and the second under them need, points. */
const HEAD = 74;
const FOOT = 20;
/** So far out they are as another choice of them comes. */
const AGAIN = 0.6;
/** The picture under them is waited for no longer than this. */
const LANDS_MS = 700;
/** Those that take the place of others wait so long for their pictures. */
const STANDS_MS = 1_500;
/**
 * When he goes from one to the next this quickly there is no time to turn: the next one takes the
 * place in front as it is, so that one of them always stands clearly before the others.
 */
const SWEEP_MS = [45, 150] as const;

interface Kept {
  held: Held;
  whole: boolean;
  since: number;
  used: number;
}

const mix = (a: number, b: number, by: number) => a + (b - a) * by;
const smooth = (by: number) => by * by * (3 - 2 * by);
const within = (n: number, low: number, high: number) => Math.min(Math.max(n, low), high);

export function createFan(of: FanOf): FanView | undefined {
  const { host, clip, label } = of;
  const { frames, rate } = clip;
  const canvas = document.createElement("canvas");
  const paint = createPaint(canvas);
  if (!paint) return undefined;
  host.append(canvas);

  let state: FanState | undefined;
  let stops: readonly number[] | undefined;
  /** Where a frame lies in the row. */
  const among = (frame: number) => (stops ? placeAmong(stops, frame) : frame);
  /** Few stand evenly, many lie closer around him. */
  const closest = () => (stops ? (stops.length <= FEW ? stops.length : CLOSE_CARDS) : CLOSE * rate);
  const open: Spring = { now: 0, speed: 0 };
  const at: Spring = { now: 0, speed: 0 };
  const close: Spring = { now: CLOSE * rate, speed: 0 };
  const middle: Spring = { now: 0, speed: 0 };
  const facing = new Map<number, Spring>();
  const kept = new Map<number, Kept>();
  let small: Sheet | undefined;
  let all: Card[] = [];
  let asked = "";
  let running = 0;
  let last = 0;
  let covers = false;
  /** They were on screen once. */
  let covered = false;
  let shutSince = 0;
  let turnedAt = 0;
  let gone = false;
  let stage = { w: 0, h: 0 };
  let picture = of.rect();
  const made = performance.now();

  const dpr = () => Math.min(window.devicePixelRatio || 1, 2);
  const whole = () => picture.h * dpr();
  const sizeOf = (one: Picture) =>
    one instanceof HTMLVideoElement
      ? [one.videoWidth, one.videoHeight]
      : [one.displayWidth, one.displayHeight];

  const take = (frame: number, one: Picture, full: boolean) => {
    const old = kept.get(frame);
    if (old?.whole && !full) return;
    const [w = 0, h = 0] = sizeOf(one);
    const held = paint.take(one, w, h, full ? whole() : whole() / 2, old?.held);
    if (!held) return;
    if (old && old.held !== held) paint.drop(old.held);
    const now = performance.now();
    kept.set(frame, { held, whole: full, since: old?.since ?? now, used: now });
    if (kept.size > KEPT) {
      const [oldest] = [...kept].reduce((a, b) => (a[1].used <= b[1].used ? a : b));
      const drop = kept.get(oldest);
      if (drop && oldest !== frame) {
        paint.drop(drop.held);
        kept.delete(oldest);
      }
    }
    wake();
  };
  const source = openSource({
    ...clip,
    give: (frame, one) => take(frame, one, frame === state?.focus),
  });

  const fan = (): Fan => {
    const { w } = slot();
    const edge = Math.min(w * 0.42 + 22, stage.w * 0.2);
    return {
      frames: stops?.length ?? frames,
      left: edge,
      right: stage.w - edge,
      at: at.now,
      close: close.now,
    };
  };
  const ratio = () => picture.w / picture.h;
  /** Under what stands at the top of the stage, and over the second on the lower edge. */
  const room = () => Math.max(120, stage.h - HEAD - FOOT);
  /** A card in the row, and the one that faces him. */
  const slot = () => {
    const h = Math.min(picture.h * 0.8, room() * 0.9, (stage.w * 0.4) / ratio());
    return { w: h * ratio(), h };
  };
  const front = () => {
    const h = Math.min(picture.h * 0.9, room(), (stage.w * 0.52) / ratio());
    return { w: h * ratio(), h };
  };

  const measure = () => {
    stage = { w: host.clientWidth, h: host.clientHeight };
    picture = of.rect();
    paint.size(stage.w, stage.h, dpr());
  };

  const want = (to: FanState) => {
    const have = (frame: number, full: boolean) => {
      const one = kept.get(frame);
      return one !== undefined && (one.whole || !full);
    };
    const near = placed(fan(), among(to.focus));
    const rest = all
      .filter(({ frame, out }) => out > 0.25 && frame !== to.focus && !have(frame, false))
      .sort((a, b) => Math.abs(a.x - near) - Math.abs(b.x - near))
      .map(({ frame }) => frame);
    const wanted = to.open
      ? [...(have(to.focus, true) ? [] : [to.focus]), ...rest]
      : have(to.focus, true)
        ? []
        : [to.focus];
    const key = wanted.join();
    if (key === asked) return;
    asked = key;
    source.want(wanted);
  };

  const draw = (time: number) => {
    running = 0;
    if (gone || !state) return;
    // Without a picture on them they would be seen empty where others stand.
    if (of.stands && !covered && state.open && !small && performance.now() - made < STANDS_MS) {
      return wake();
    }
    const seconds = last ? within((time - last) / 1000, 0.001, 0.034) : 1 / 60;
    last = time;
    const { focus, picked } = state;
    let moves = follow(open, state.open ? 1 : 0, state.open ? 9.5 : 12, seconds, 0.0008);
    moves = follow(at, among(state.at), 11, seconds, 0.01) || moves;
    moves = follow(close, state.fine && !stops ? FINE : closest(), 11, seconds, 0.01) || moves;

    const row = fan();
    all = cards(row).map((card) => ({ ...card, frame: stops?.[card.frame] ?? card.frame }));
    // Those that must be there stand there, also where no other of their kind does.
    for (const frame of new Set([focus, ...picked])) {
      const had = all.find((one) => one.frame === frame);
      if (had) had.out = 1;
      else {
        const after = all.findIndex((one) => one.frame > frame);
        const one = { frame, x: placed(row, among(frame)), out: 1 };
        if (after < 0) all.push(one);
        else all.splice(after, 0, one);
      }
    }
    moves = follow(middle, placed(row, among(focus)), 20, seconds, 0.05) || moves;
    for (const { frame } of all) {
      if (frame === focus && !facing.has(frame)) facing.set(frame, { now: 0, speed: 0 });
    }
    for (const [frame, spring] of facing) {
      const turns = follow(spring, frame === focus ? 1 : 0, 19, seconds, 0.002);
      moves = turns || moves;
      if (!turns && frame !== focus) facing.delete(frame);
    }

    // While the clip plays under them, the one that goes back is the clip itself.
    const seen = of.seen();
    if (!state.open && of.plays() && seen) take(focus, seen, true);

    const cardOf = slot();
    const frontOf = front();
    const flat = { x: picture.x + picture.w / 2, y: picture.y + picture.h / 2 };
    const eye = { x: stage.w * EYE.x, y: stage.h * EYE.y };
    const facingX = within(middle.now, frontOf.w / 2 + 12, stage.w - frontOf.w / 2 - 12);
    const o = open.now;
    const reach = Math.max(1, row.right - row.left);

    const poseOf = ({ frame, x, out }: Card): { pose: Pose; faces: number } => {
      const faces = smooth(within(facing.get(frame)?.now ?? 0, 0, 1));
      const far = Math.abs(x - middle.now);
      const first = frame === focus;
      // The nearest leave the picture first and come back last.
      const went = first ? o : within(o * 1.3 - 0.3 * Math.min(1, far / reach), 0, 1);
      const by = smooth(went);
      const along = within((x - row.left) / reach, 0, 1);
      const apart = x - middle.now;
      const aside =
        Math.tanh(apart / 26) * Math.exp(-Math.abs(apart) / (frontOf.w * 0.75)) * frontOf.w * 0.2;
      const z = mix(-130 - 330 * along, 0, faces);
      const depth = (DEPTH - z) / DEPTH;
      const sx = mix(x + aside, facingX, faces);
      const cy = Math.max(picture.y + picture.h * 0.482, HEAD + frontOf.h / 2);
      const slotX = eye.x + (sx - eye.x) * depth;
      const slotY = eye.y + (cy - eye.y) * depth;
      const isPicked = picked.includes(frame);
      return {
        faces,
        pose: {
          x: mix(flat.x, slotX, by),
          y: mix(flat.y, slotY, by),
          w: mix(picture.w, mix(cardOf.w, frontOf.w, faces), by),
          h: mix(picture.h, mix(cardOf.h, frontOf.h, faces), by),
          z: z * by,
          turn: TURN * (1 - faces) * by,
          round: of.round,
          light: mix(1, mix(0.86 - 0.3 * along, 1, isPicked ? 1 : faces), by),
          shadow: mix(0.5, 0.75, faces) * by * smooth(out),
          ring: isPicked ? 4 * by : 3 * faces * by,
          ringColour: isPicked ? of.colours.picked : of.colours.face,
        },
      };
    };

    paint.begin();
    const now = performance.now();
    const drawn = all.toReversed().map((card) => ({ card, ...poseOf(card) }));
    // What turns to him stands before all others.
    drawn.sort((a, b) =>
      a.card.frame === focus || b.card.frame === focus
        ? Number(a.card.frame === focus) - Number(b.card.frame === focus)
        : a.faces > 0.02 || b.faces > 0.02
          ? a.faces - b.faces
          : 0,
    );
    // Behind the picture as it lies flat there is nothing to see.
    for (const { card, pose } of o > 0.0005 ? drawn : drawn.slice(-1)) {
      const one = kept.get(card.frame);
      let sharp = 0;
      if (one) {
        one.used = now;
        sharp = small ? within((now - one.since) / 1000 / SHARPENS, 0, 1) : 1;
        moves ||= sharp < 1;
      }
      paint.card(pose, one?.held, sharp, small && placeOf(small, nearestOf(card.frame / rate)));
      if (card.frame === focus) {
        const under = pose.y + pose.h / 2;
        label.style.translate = `${(eye.x + (pose.x - eye.x) / ((DEPTH - pose.z) / DEPTH)).toFixed(1)}px ${under.toFixed(1)}px`;
        label.style.opacity = String(within(o * 2 - 1, 0, 1));
      }
    }

    want(state);
    if (!covers) {
      covers = true;
      covered = true;
      of.onCover(true);
    }
    if (!state.open && !moves) {
      if (of.landed() || now - shutSince > LANDS_MS) return end();
      moves = true;
    }
    if (moves) wake();
    else last = 0;
  };
  const nearestOf = (second: number) => {
    const times = small?.times ?? [];
    let [low, high] = [0, times.length - 1];
    while (low < high) {
      const half = (low + high + 1) >> 1;
      if ((times[half] ?? 0) <= second + 0.001) low = half;
      else high = half - 1;
    }
    return low;
  };
  /** They are in the picture again: it is seen itself, and nothing of them is left. */
  const end = () => {
    covers = false;
    state = undefined;
    last = 0;
    label.style.opacity = "0";
    of.onCover(false);
    paint.begin();
    source.want([]);
    asked = "";
  };
  const wake = () => {
    if (!running && !gone) running = requestAnimationFrame(draw);
  };
  const resized = new ResizeObserver(() => {
    measure();
    if (!state) return;
    // The canvas is empty once its size has changed: it is drawn again before he sees that.
    cancelAnimationFrame(running);
    draw(performance.now());
  });
  resized.observe(host);
  measure();

  return {
    set(next) {
      const begins = !state;
      const others = stops?.join() !== next.stops?.join();
      stops = next.stops;
      if (others && !begins) {
        // Another choice: they come out of the picture anew, from halfway.
        at.now = among(next.at);
        at.speed = 0;
        close.now = closest();
        middle.now = placed(fan(), among(next.focus));
        middle.speed = 0;
        facing.clear();
        facing.set(next.focus, { now: 1, speed: 0 });
        open.now = Math.min(open.now, AGAIN);
      }
      if (begins) {
        if (!next.open) return;
        measure();
        open.now = of.stands && !covered ? 1 : 0;
        open.speed = 0;
        at.now = among(next.at);
        at.speed = 0;
        close.now = closest();
        facing.clear();
        facing.set(next.focus, { now: 1, speed: 0 });
        middle.now = placed(fan(), among(next.focus));
        middle.speed = 0;
        const seen = of.seen();
        // The first one is the picture itself, to the point.
        if (seen && seen.readyState >= 2) take(next.focus, seen, true);
      }
      const now = performance.now();
      if (state?.open && !next.open) shutSince = now;
      if (!begins && state && next.focus !== state.focus) {
        const [quick, slow] = SWEEP_MS;
        const gives = within((slow - (now - turnedAt)) / (slow - quick), 0, 1);
        turnedAt = now;
        const front = facing.get(state.focus);
        if (front && gives > 0) {
          const own = facing.get(next.focus)?.now ?? 0;
          facing.set(next.focus, { now: Math.max(own, front.now * gives), speed: 0 });
          facing.set(state.focus, { now: front.now * (1 - 0.7 * gives), speed: 0 });
        }
      }
      state = next;
      wake();
    },
    sheet(sheet, image) {
      small = sheet;
      paint.sheet(image);
      wake();
    },
    under: (x) => under(all, x),
    density: () => {
      const [row, now] = [fan(), among(state?.at ?? 0)];
      return 1 / Math.max(0.001, placed(row, now + 1) - placed(row, now));
    },
    close() {
      gone = true;
      cancelAnimationFrame(running);
      resized.disconnect();
      source.close();
      paint.close();
      canvas.remove();
      if (covers) of.onCover(false);
    },
  };
}
