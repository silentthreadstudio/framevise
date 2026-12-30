/**
 * Separate sounds played as one, held to a picture. They share one clock, so that they never part
 * from each other; where the picture is somewhere else, all of them are begun again there.
 */

/** Further from the picture than this they are begun again, seconds. */
export const FAR = 0.07;
/** So far on the picture runs evenly, seconds. */
export const RUNS = 0.08;
/** How often it is looked at, ms. */
const HOLD_MS = 250;
/** So long a sound comes and goes, that it does not click. */
const FADE = 0.012;

export interface Mix {
  /** Plays all of them from a second on. */
  start(second: number): void;
  stop(): void;
  /** The second that is heard now; none while it is still. */
  at(): number | undefined;
  /** The parts that are heard. */
  hear(parts: ReadonlySet<string>): void;
  end(): void;
}

export function createMix(context: AudioContext, sounds: ReadonlyMap<string, AudioBuffer>): Mix {
  const gains = new Map([...sounds.keys()].map((part) => [part, context.createGain()]));
  for (const gain of gains.values()) {
    gain.gain.value = 0;
    gain.connect(context.destination);
  }
  const late = () => (context.outputLatency || 0) + context.baseLatency;
  let running: { from: number; since: number; end(): void } | undefined;
  const stop = () => {
    running?.end();
    running = undefined;
  };
  return {
    stop,
    start(second) {
      stop();
      const since = context.currentTime;
      // What is heard comes a little later than it is asked for: it begins so much further on.
      const from = second + late();
      const sources = [...sounds].flatMap(([part, buffer]) => {
        const gain = gains.get(part);
        if (!gain || from >= buffer.duration) return [];
        const source = context.createBufferSource();
        source.buffer = buffer;
        const own = context.createGain();
        own.gain.setValueAtTime(0, since);
        own.gain.linearRampToValueAtTime(1, since + FADE);
        source.connect(own).connect(gain);
        source.start(since, from);
        return [{ source, own }];
      });
      running = {
        ...{ from, since },
        end: () => {
          const now = context.currentTime;
          for (const { source, own } of sources) {
            own.gain.cancelScheduledValues(now);
            own.gain.setValueAtTime(1, now);
            own.gain.linearRampToValueAtTime(0, now + FADE);
            source.stop(now + FADE);
          }
        },
      };
    },
    at: () => running && running.from + context.currentTime - running.since - late(),
    hear(parts) {
      for (const [part, gain] of gains) {
        gain.gain.setTargetAtTime(parts.has(part) ? 1 : 0, context.currentTime, FADE);
      }
    },
    end() {
      stop();
      for (const gain of gains.values()) gain.disconnect();
    },
  };
}

type Picture = Pick<HTMLVideoElement, "currentTime" | "paused" | "seeking"> & EventTarget;

/** The sounds begin, stop and jump with the picture; returns how to end it. */
export function follow(video: Picture, mix: Pick<Mix, "start" | "stop" | "at">): () => void {
  let waits: ReturnType<typeof setInterval> | undefined;
  const stop = () => {
    clearInterval(waits);
    mix.stop();
  };
  /** A picture that begins stumbles for some 40 ms: the sounds leave once it runs. */
  const start = () => {
    stop();
    const { currentTime: stood } = video;
    waits = setInterval(() => {
      if (video.paused || video.seeking) return clearInterval(waits);
      if (Math.abs(video.currentTime - stood) < RUNS) return;
      clearInterval(waits);
      mix.start(video.currentTime);
    }, 4);
  };
  const heard: [string, () => void][] = [
    ["playing", start],
    ["seeked", start],
    ["pause", stop],
    ["waiting", stop],
    ["seeking", stop],
    ["ended", stop],
  ];
  for (const [event, does] of heard) video.addEventListener(event, does);
  const timer = setInterval(() => {
    const at = mix.at();
    if (at === undefined || video.paused || video.seeking) return;
    if (Math.abs(at - video.currentTime) > FAR) mix.start(video.currentTime);
  }, HOLD_MS);
  start();
  return () => {
    clearInterval(timer);
    for (const [event, does] of heard) video.removeEventListener(event, does);
    stop();
  };
}
