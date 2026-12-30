/**
 * A file that did not load is asked for again until it is there: a drawing is often looked at in the
 * moment in which it is saved. The pauses grow, and as soon as a file of the film changed, all that
 * wait ask at once (`askAgain`).
 */
const FIRST_MS = 400;
const LONGEST_MS = 15_000;

/** The pause before the next time, after `tries` that failed. */
export const pause = (tries: number): number => Math.min(LONGEST_MS, FIRST_MS * 2 ** tries);

const waiting = new Set<() => void>();
/** A file of the film changed: whoever waits for one asks now. */
export function askAgain(): void {
  for (const ask of [...waiting]) ask();
}

/** Runs `ask` after its pause, or as soon as a file changed; the answer calls it off. */
export function later(tries: number, ask: () => void): () => void {
  const now = () => {
    off();
    ask();
  };
  const timer = setTimeout(now, pause(tries));
  const off = () => {
    clearTimeout(timer);
    waiting.delete(now);
  };
  waiting.add(now);
  return off;
}

/**
 * Asks with `load` until it does not fail, then says so. `failed` hears of every time that did, with
 * how many there were. The answer stops it.
 */
export function until<T>(
  load: () => Promise<T>,
  there: (made: T) => void,
  failed?: (tries: number) => void,
): () => void {
  let gone = false;
  let off = () => {};
  const ask = (tries: number) =>
    load().then(
      (made) => {
        if (!gone) there(made);
      },
      () => {
        if (gone) return;
        off = later(tries, () => void ask(tries + 1));
        failed?.(tries + 1);
      },
    );
  void ask(0);
  return () => {
    gone = true;
    off();
  };
}

/** The file that an address leads to, whatever version of it. */
export const fileOf = (src: string): string => src.split(/[?#]/)[0] ?? src;

/** Loads a picture where nobody sees it. */
export function loadPicture(src: string): Promise<HTMLImageElement> {
  const image = new Image();
  image.crossOrigin = "anonymous";
  image.src = src;
  return image.decode().then(() => image);
}

const tried = new WeakMap<HTMLMediaElement, number>();
/** For `onError` of a clip: it loads again by itself, as long as it stands on the page. */
export function reload({ currentTarget: clip }: { currentTarget: HTMLMediaElement }): void {
  const tries = tried.get(clip) ?? 0;
  tried.set(clip, tries + 1);
  later(tries, () => {
    if (clip.isConnected && clip.error) clip.load();
  });
}
