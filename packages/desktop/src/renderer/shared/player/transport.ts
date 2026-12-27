/**
 * The one player's position. Frame n is sought at the middle of the frame, (n + 0.5) / fps (ADR
 * 004), and what is on screen is what `requestVideoFrameCallback` reports, never what was asked
 * for. One seek is under way at a time; what is asked meanwhile is sought once it lands.
 */

/** What the transport uses of a video element. */
export interface Video {
  currentTime: number;
  readonly duration: number;
  readonly paused: boolean;
  readonly seeking: boolean;
  readonly readyState: number;
  play(): Promise<void>;
  pause(): void;
  requestVideoFrameCallback(done: (now: number, frame: { mediaTime: number }) => void): number;
  cancelVideoFrameCallback(handle: number): void;
  addEventListener(type: string, listener: () => void): void;
  removeEventListener(type: string, listener: () => void): void;
}

export interface Position {
  /** The frame last reported on screen; undefined until one is. */
  shown: number | undefined;
  /** The frame asked for. */
  wanted: number;
  playing: boolean;
  /** How many frames there are to go to. */
  frames: number;
}

/** What the controls and the timeline drive: one video, or several as one (group.ts). */
export interface Player {
  current(): Position;
  subscribe(listener: () => void): () => void;
  go(frame: number): void;
  step(by: number): void;
  toggle(): void;
}

export interface Transport extends Player {
  /** The element on screen, or none. The frame asked for is kept across a change. */
  attach(video: Video | undefined, frames?: number, rate?: number): void;
  /** Plays on from the picture on screen. */
  play(): void;
}

/** A seek that finished and reported no frame by now is not going to. */
export const UNCONFIRMED_MS = 400;

export const seekTime = (frame: number, fps: number) => (frame + 0.5) / fps;

export function createTransport(film: number): Transport {
  /** The rate of the file on screen, which is the film's unless the file differs. */
  let fps = film;
  let video: Video | undefined;
  let position: Position = { shown: undefined, wanted: 0, playing: false, frames: 0 };
  /** The frame of the seek under way. */
  let pending: number | undefined;
  let detach: (() => void) | undefined;
  /** The frame count read from the file, once it has been. */
  let counted: number | undefined;
  /** Where in the file the frame last reported starts, in seconds. */
  let time: number | undefined;
  const listeners = new Set<() => void>();

  const set = (next: Partial<Position>) => {
    position = { ...position, ...next };
    for (const listener of listeners) listener();
  };
  const clamp = (frame: number) =>
    Math.max(0, Math.min(Math.round(frame), Math.max(position.frames - 1, 0)));
  const seek = (frame: number) => {
    if (!video) return;
    pending = frame;
    video.currentTime = seekTime(frame, fps);
  };

  /** The rate has changed under the same picture: its frame is another number. */
  const recount = () => {
    if (position.shown === undefined || time === undefined) {
      // Nothing is on screen to count: a seek under way is made again at the new rate.
      if (pending !== undefined) seek(clamp(position.wanted));
      return;
    }
    pending = undefined;
    const shown = Math.max(0, Math.round(time * fps));
    set({ shown, wanted: clamp(shown) });
  };

  const attach = (next: Video | undefined, frames?: number, rate = film) => {
    const changed = rate !== fps;
    counted = frames;
    fps = rate;
    // The same picture, now that more is known of it. Seeking to where it already is can
    // present nothing, so what is on screen is kept.
    if (next && next === video) {
      if (frames !== undefined) set({ frames });
      if (changed) recount();
      else if (position.wanted > clamp(position.wanted)) go(position.wanted);
      return;
    }
    detach?.();
    detach = undefined;
    video = next;
    pending = undefined;
    time = undefined;
    if (!next) return set({ shown: undefined, playing: false });
    let handle = 0;
    let late: ReturnType<typeof setTimeout> | undefined;
    let retried = false;
    const onFrame = (_: number, { mediaTime }: { mediaTime: number }) => {
      handle = next.requestVideoFrameCallback(onFrame);
      time = mediaTime;
      const shown = Math.max(0, Math.round(mediaTime * fps));
      if (!next.paused) {
        // A file that is ready only once it plays sought its place again: no seek outlives that.
        pending = undefined;
        return set({ shown, wanted: clamp(shown), playing: true });
      }
      // A frame from before the seek under way: it is on screen, and the seek is still to land.
      if (pending !== undefined && shown !== pending && next.seeking) return set({ shown });
      clearTimeout(late);
      retried = false;
      const sought = pending;
      pending = undefined;
      // With nothing asked for, wherever the picture stopped is where we are.
      if (sought === undefined) return set({ shown, wanted: clamp(shown), playing: false });
      set({ shown, playing: false });
      if (position.wanted !== sought) seek(position.wanted);
    };
    const onSeeked = () => {
      clearTimeout(late);
      late = setTimeout(() => {
        if (pending === undefined || !next.paused) return;
        // Asked once more, a hair off the middle, so the element has to present a frame again.
        if (!retried) {
          retried = true;
          next.currentTime = seekTime(pending, fps) + 0.001 / fps;
          return;
        }
        const sought = pending;
        pending = undefined;
        set({ shown: undefined });
        // What was asked for meanwhile is still asked for.
        if (position.wanted !== sought) seek(position.wanted);
      }, UNCONFIRMED_MS);
    };
    const onReady = () => {
      const total = counted ?? Math.round(next.duration * fps);
      set({ frames: Number.isFinite(total) ? total : 0 });
      set({ wanted: clamp(position.wanted) });
      seek(position.wanted);
    };
    const onPlay = () => set({ playing: true });
    const onStop = () => {
      set({ playing: false });
      if (position.shown !== undefined) set({ wanted: clamp(position.shown) });
    };
    const events: [string, () => void][] = [
      ["seeked", onSeeked],
      ["loadeddata", onReady],
      ["play", onPlay],
      ["pause", onStop],
    ];
    for (const [type, listener] of events) next.addEventListener(type, listener);
    handle = next.requestVideoFrameCallback(onFrame);
    detach = () => {
      clearTimeout(late);
      next.cancelVideoFrameCallback(handle);
      for (const [type, listener] of events) next.removeEventListener(type, listener);
      next.pause();
    };
    set({ shown: undefined, playing: false, frames: frames ?? position.frames });
    // HAVE_CURRENT_DATA: there is a picture to go to already.
    if (next.readyState >= 2) onReady();
  };

  const go = (frame: number) => {
    if (!video) return;
    const wanted = clamp(frame);
    if (!video.paused) video.pause();
    set({ wanted, playing: false });
    if (pending === undefined && position.shown !== wanted) seek(wanted);
  };

  const play = () => {
    if (!video?.paused) return;
    pending = undefined;
    video.play().catch(() => set({ playing: false }));
  };

  return {
    current: () => position,
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    attach,
    go,
    step: (by) => go(position.wanted + by),
    play,
    toggle() {
      if (!video) return;
      if (!video.paused) return video.pause();
      // From the last frame, Play starts the film again.
      if (position.wanted >= position.frames - 1) video.currentTime = seekTime(0, fps);
      play();
    },
  };
}
