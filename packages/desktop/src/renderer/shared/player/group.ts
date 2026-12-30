/**
 * Several clips played as one: they start in the same moment, stay on the same second and stop on
 * the same frame, so that what differs between them is the work and not the player. Time is counted
 * in frames of the fastest clip; a clip that has ended waits on its last picture.
 */
import {
  createTransport,
  type Player,
  type Position,
  type Transport,
  type Video,
} from "./transport.ts";

export interface Clip {
  video: Video & { playbackRate: number };
  frames: number;
  rate: number;
}

export interface Group extends Player {
  /** What is on screen now. The moment gone to is kept across a change. */
  set(clips: ReadonlyMap<string, Clip>): void;
  /** The clip that is heard: the others are held to it, never it to them. */
  lead(id: string | undefined): void;
  pause(): void;
  /**
   * While he goes through the frames beside the clips, the place moves and no clip follows. Turned
   * off, and by Play, they go to where he is.
   */
  look(on: boolean): void;
  /** Plays from one frame to another, and is then back where he was. */
  around(from: number, to: number): void;
  /** Frames a second of the group. */
  rate(): number;
  /** Where the picture that a clip shows now begins, in seconds of that clip. */
  seconds(id: string): number;
}

/** The longest that clips which have not arrived hold up the others. */
export const START_MS = 1_500;
/** Further apart than this many seconds, a clip jumps to the one heard. */
const FAR = 0.15;
/**
 * Nearer than one picture they are left alone: each change of speed costs a clip some 20 ms, so
 * that correcting every small difference would make them drift. Between the two it catches up.
 */
const NEAR = 1 / 30;

interface Member extends Clip {
  transport: Transport;
}

export function createGroup(): Group {
  let members = new Map<string, Member>();
  let heard: string | undefined;
  let fps = 30;
  let position: Position = { shown: undefined, wanted: 0, playing: false, frames: 0 };
  /** Asked to play and not all in place yet: ends the waiting. */
  let starting: (() => void) | undefined;
  let running = false;
  let looking = false;
  /** Played for a look around a place: where it ends, and where he was before. */
  let round: { to: number; back: number } | undefined;
  let undo: (() => void)[] = [];
  const listeners = new Set<() => void>();

  const set = (next: Partial<Position>) => {
    const now = { ...position, ...next };
    if ((Object.keys(now) as (keyof Position)[]).every((key) => now[key] === position[key])) return;
    position = now;
    for (const listener of listeners) listener();
  };
  const clamp = (frame: number) =>
    Math.max(0, Math.min(Math.round(frame), Math.max(position.frames - 1, 0)));
  /** The picture a clip shows at a frame of the group. */
  const of = ({ rate, frames }: Clip, frame: number) =>
    Math.min(Math.floor((frame / fps) * rate + 1e-3), Math.max(frames - 1, 0));
  const lasts = ({ rate, frames }: Clip) => frames / rate;
  const all = () => [...members.values()];
  const arrived = () => all().every((m) => m.transport.current().shown === of(m, position.wanted));

  /** The clip the others go by: the one heard, and once it has ended the longest still playing. */
  const leader = () => {
    const playing = all().filter((m) => !m.video.paused);
    const own = heard === undefined ? undefined : members.get(heard);
    if (own && playing.includes(own)) return own;
    return playing.sort((a, b) => lasts(b) - lasts(a))[0];
  };

  const keepTogether = (first: Member) => {
    for (const m of all()) {
      if (m === first || m.video.paused || m.video.seeking) continue;
      const { video } = m;
      const apart = video.currentTime - first.video.currentTime;
      if (Math.abs(apart) > FAR) {
        video.currentTime = first.video.currentTime;
        video.playbackRate = 1;
      } else if (video.playbackRate === 1) {
        if (Math.abs(apart) > NEAR) video.playbackRate = apart < 0 ? 1.08 : 0.92;
      } else if (apart === 0 || apart < 0 !== video.playbackRate > 1) {
        video.playbackRate = 1;
      }
    }
    if (first.video.playbackRate !== 1) first.video.playbackRate = 1;
  };

  /**
   * A clip that stops can still present the picture after the one he saw, and then takes that one
   * for its place: it is sent back.
   */
  const hold = () => {
    for (const m of all()) {
      const wanted = of(m, position.wanted);
      if (m.transport.current().wanted !== wanted) m.transport.go(wanted);
    }
  };

  const moved = () => {
    if (looking) return;
    if (!running) hold();
    if (starting) {
      if (arrived()) start();
      return;
    }
    if (!running) return set({ shown: arrived() ? position.wanted : undefined });
    const first = leader();
    if (!first) {
      // All have come to their end by themselves, or something else stopped them.
      running = false;
      if (round) return go(round.back);
      const last = position.frames - 1;
      return land(last - position.wanted <= 3 ? last : position.wanted);
    }
    keepTogether(first);
    const { shown } = first.transport.current();
    if (shown === undefined) return;
    const now = clamp((shown / first.rate) * fps);
    if (round && now >= round.to) return go(round.back);
    // A clip's first report may be of the picture it stood on.
    if (now >= position.wanted || position.wanted - now > fps) set({ shown: now, wanted: now });
  };

  /** Every clip on its picture of one frame, and still. */
  const land = (frame: number) => {
    const wanted = clamp(frame);
    // What he looks at is on screen, though by none of them.
    if (looking) return set({ wanted, shown: wanted, playing: false });
    set({ wanted, playing: false });
    for (const m of all()) {
      m.video.playbackRate = 1;
      m.transport.go(of(m, wanted));
    }
    set({ shown: arrived() ? wanted : undefined });
  };

  const start = () => {
    starting?.();
    starting = undefined;
    running = true;
    const at = position.wanted;
    // One after another without a pause between, so that they leave in the same moment.
    for (const m of all()) if (of(m, at) < m.frames - 1) m.transport.play();
  };

  const pause = () => {
    round = undefined;
    starting?.();
    starting = undefined;
    running = false;
    land(position.wanted);
  };

  const look = (on: boolean) => {
    if (on === looking) return;
    if (on && (running || starting)) pause();
    looking = on;
    land(position.wanted);
  };

  const go = (frame: number) => {
    round = undefined;
    starting?.();
    starting = undefined;
    running = false;
    land(frame);
  };

  const toggle = () => {
    if (members.size === 0) return;
    look(false);
    if (position.playing) return pause();
    // From the last picture, Play begins again.
    if (position.wanted >= position.frames - 1) land(0);
    const late = setTimeout(() => starting && start(), START_MS);
    starting = () => clearTimeout(late);
    set({ playing: true });
    if (arrived()) start();
  };

  return {
    current: () => position,
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    rate: () => fps,
    seconds(id) {
      const clip = members.get(id);
      // Rounded up, so that this second is still of the same picture.
      return clip ? Math.ceil((of(clip, position.wanted) / clip.rate) * 1000 - 1e-6) / 1000 : 0;
    },
    set(clips) {
      const same =
        clips.size === members.size &&
        [...clips].every(([id, clip]) => {
          const m = members.get(id);
          return m?.video === clip.video && m.frames === clip.frames && m.rate === clip.rate;
        });
      if (same) return;
      const seconds = position.wanted / fps;
      round = undefined;
      for (const end of undo) end();
      starting?.();
      starting = undefined;
      running = false;
      const kept = members;
      members = new Map();
      undo = [];
      fps = Math.max(1, ...[...clips.values()].map(({ rate }) => rate));
      if (clips.size === 0) fps = 30;
      const frames = Math.max(0, ...[...clips.values()].map((c) => Math.round(lasts(c) * fps)));
      position = { ...position, frames, shown: undefined, playing: false };
      position.wanted = frames ? clamp(seconds * fps) : Math.round(seconds * fps);
      for (const [id, clip] of clips) {
        const old = kept.get(id);
        const known = old?.video === clip.video && old.rate === clip.rate;
        const transport = known ? old.transport : createTransport(clip.rate);
        const member = { ...clip, transport };
        members.set(id, member);
        transport.attach(clip.video, clip.frames, clip.rate);
        undo.push(transport.subscribe(moved));
        transport.go(of(member, position.wanted));
      }
      for (const [id, old] of kept) {
        if (members.get(id)?.transport !== old.transport) old.transport.attach(undefined);
      }
      for (const listener of listeners) listener();
      moved();
    },
    lead(id) {
      heard = id;
    },
    go,
    step: (by) => go(position.wanted + by),
    pause,
    look,
    toggle,
    around(from, to) {
      if (members.size === 0) return;
      const back = round?.back ?? position.wanted;
      look(false);
      go(from);
      toggle();
      round = { to: clamp(to), back };
    },
  };
}
