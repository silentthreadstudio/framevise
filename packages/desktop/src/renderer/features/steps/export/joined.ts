/**
 * The film and the outro after it as one player with one line of time: the film plays to its end,
 * the outro goes on from its last picture, and what goes to a frame goes to the clip that has it.
 */
import type { Group } from "../../../shared/player/group.ts";
import type { Position, Transport } from "../../../shared/player/transport.ts";

export interface Joined extends Group {
  /** How long the outro is, in seconds; 0 while none comes. */
  lasts(seconds: number): void;
  /** The film alone. */
  film(): Position;
  /** Whether the outro is what is seen. */
  after(): boolean;
  /** Plays the outro alone, from its start. */
  playAfter(): void;
}

export function join(film: Group, outro: Pick<Transport, keyof Group & keyof Transport>): Joined {
  let seconds = 0;
  let after = false;
  let was = film.current();
  const listeners = new Set<() => void>();
  const tell = () => {
    for (const listener of listeners) listener();
  };
  const length = () => Math.round(seconds * film.rate());
  const last = () => film.current().frames - 1;
  const turn = (to: boolean) => {
    if (after === to) return;
    after = to;
    if (!to) outro.go(0);
    tell();
  };
  const enter = () => {
    outro.go(0);
    turn(true);
    if (!outro.current().playing) outro.toggle();
  };

  const onFilm = () => {
    const now = film.current();
    const { playing } = was;
    was = now;
    if (now.playing) turn(false);
    // It came to its end by itself.
    else if (playing && now.frames > 0 && now.wanted >= last() && length() > 0) return enter();
    tell();
  };
  const onOutro = () => after && tell();
  let undo: (() => void)[] = [];

  const current = (): Position => {
    const now = film.current();
    if (now.frames === 0) return now;
    const frames = now.frames + length();
    if (!after) return { ...now, frames };
    const { wanted, playing } = outro.current();
    const at = Math.min(frames - 1, now.frames + wanted);
    return { shown: at, wanted: at, playing, frames };
  };
  const go = (frame: number) => {
    const { frames } = film.current();
    if (frame < frames || length() === 0) {
      turn(false);
      return film.go(frame);
    }
    film.pause();
    turn(true);
    outro.go(Math.min(frame - frames, length() - 1));
  };

  return {
    ...film,
    current,
    subscribe(listener) {
      if (listeners.size === 0) undo = [film.subscribe(onFilm), outro.subscribe(onOutro)];
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0) for (const end of undo.splice(0)) end();
      };
    },
    go,
    step: (by) => go(current().wanted + by),
    pause() {
      if (after && outro.current().playing) outro.toggle();
      film.pause();
    },
    toggle() {
      if (!after) return film.toggle();
      // From its last picture all of it begins again.
      if (!outro.current().playing && outro.current().wanted >= length() - 1) {
        turn(false);
        film.go(0);
        return film.toggle();
      }
      outro.toggle();
    },
    lasts(to) {
      if (to === seconds) return;
      seconds = to;
      if (to === 0) turn(false);
      tell();
    },
    film: film.current,
    after: () => after,
    playAfter() {
      film.pause();
      if (length() > 0) enter();
    },
  };
}
