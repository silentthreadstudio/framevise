/** The film's time while its sketches play: the sound's own clock, or a plain one without a sound. */
import { useEffect, useRef, useState } from "react";

export interface Clock {
  playing: boolean;
  /** The second he stands on; none while he looks at the whole film. */
  at: number | undefined;
  play(): void;
  pause(): void;
  goTo(time: number): void;
  /** Back to the whole film. */
  leave(): void;
}

export function useClock(sound: HTMLAudioElement | null, length: number): Clock {
  const [playing, setPlaying] = useState(false);
  const [at, setAt] = useState<number>();
  const time = useRef(0);

  useEffect(() => {
    if (!playing) return;
    let frame = 0;
    let last = performance.now();
    const step = (now: number) => {
      const own = sound && !sound.paused && !sound.ended ? sound.currentTime : undefined;
      time.current = own ?? time.current + (now - last) / 1000;
      last = now;
      if (time.current >= length) {
        sound?.pause();
        setPlaying(false);
        // It is over: the whole film lies there again.
        setAt(undefined);
        return;
      }
      setAt(time.current);
      frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [playing, sound, length]);

  // With another sound, or without one, nothing goes on by itself.
  useEffect(
    () => () => {
      sound?.pause();
      setPlaying(false);
    },
    [sound],
  );

  const goTo = (to: number) => {
    time.current = Math.max(0, Math.min(to, length - 0.01));
    if (sound && Number.isFinite(sound.duration)) {
      sound.currentTime = Math.min(time.current, sound.duration);
    }
    setAt(time.current);
  };
  return {
    playing,
    at,
    goTo,
    play: () => {
      for (const other of document.querySelectorAll<HTMLMediaElement>("audio, video")) {
        other.pause();
      }
      goTo(at ?? 0);
      setPlaying(true);
      // Where the sound ends before the film, the sketches go on without it.
      if (sound && time.current < sound.duration) sound.play().catch(() => {});
    },
    pause: () => {
      sound?.pause();
      setPlaying(false);
    },
    leave: () => {
      sound?.pause();
      setPlaying(false);
      setAt(undefined);
    },
  };
}
