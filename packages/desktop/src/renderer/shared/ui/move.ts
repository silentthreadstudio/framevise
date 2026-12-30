/**
 * The movements of the app, all through here so that they feel like one: from page to page, a thing
 * that opens out of its place, and the bar that becomes the panel. How each one looks is in move.css,
 * by its kind. The change itself is made at once in the page; only its picture moves, so a press in
 * the middle of it does what it says. Who wants no movement gets the change alone.
 */
import { flushSync } from "react-dom";
import { fileOf } from "./loads.ts";

/**
 * `step` goes to another step, `film` into a film or out of it, `spot` between the two places of
 * Explore, `thing` opens something out of its place or back into it, `side` is the panel.
 */
export type Kind = "step" | "film" | "spot" | "thing" | "side";

export interface Of {
  /** 1 goes forward and comes from the right, -1 goes back. */
  way?: 1 | -1;
  /** The picture that grows, where it is now, and what it becomes. */
  from?: () => Element | null | undefined;
  to?: () => Element | null | undefined;
  /**
   * Whether the new page is there, after so many milliseconds: the old one stays that long, but never
   * longer than a moment.
   */
  ready?: (waited: number) => boolean;
}

/** The longest that a page is waited for before it comes as it is. */
const WAIT_MS = 240;
const LOOK_MS = 8;

export const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

const fileIn = (of: Element | null | undefined) =>
  of instanceof HTMLImageElement ? fileOf(of.src) : undefined;

/** What may be in both pages, and stays then (move.css). */
const STAYS = { side: "#side", foot: ".step:not(:has(> .page[data-done])) > .step-dock" };
const standing = () =>
  Object.entries(STAYS)
    .filter(([, where]) => document.querySelector(where))
    .map(([of]) => of);

let last = 0;
/** The changes that are not made yet: only the picture of what was is being taken. */
const due: (() => void)[] = [];
const then: (() => void)[] = [];
let named: HTMLElement[] = [];

const name = (of: Element | null | undefined) => {
  if (!(of instanceof HTMLElement)) return;
  of.style.viewTransitionName = "shot";
  named.push(of);
};
const unname = () => {
  for (const one of named) one.style.viewTransitionName = "";
  named = [];
};

/** Runs once the page has changed: at once, unless a movement is about to begin. */
export function moved(run: () => void): void {
  if (due.length > 0) then.push(run);
  else run();
}

async function settled(ready: (waited: number) => boolean): Promise<void> {
  const began = performance.now();
  const waited = () => performance.now() - began;
  while (!missed && waited() < WAIT_MS && !ready(waited())) {
    await new Promise((go) => setTimeout(go, LOOK_MS));
  }
}

/**
 * What moves cannot be pressed: the browser gives such a press to the bare document. The movement
 * ends there, and the press goes to what lies under it then.
 */
let running: ViewTransition | undefined;
let missed: [number, number] | undefined;
const press = (event: MouseEvent) => {
  if (event.target !== document.documentElement) return;
  missed = [event.clientX, event.clientY];
  running?.skipTransition();
};
const pass = () => {
  const at = missed;
  missed = undefined;
  const under = at && document.elementFromPoint(...at);
  if (under instanceof HTMLElement && under !== document.documentElement) under.click();
};

/** A key belongs to what he sees next, so the page changes before it is read. */
const key = () => {
  if (due.length === 0) return;
  for (const change of due.slice()) change();
  running?.skipTransition();
};

let atOnce = false;
/** What is moved while `run` runs is changed on the spot. */
export function onTheSpot(run: () => void): void {
  atOnce = true;
  try {
    flushSync(run);
  } finally {
    atOnce = false;
  }
}

export function move(kind: Kind, change: () => void, of: Of = {}): void {
  const root = document.documentElement;
  if (atOnce) {
    change();
    return;
  }
  if (still() || document.hidden || !document.startViewTransition) {
    flushSync(change);
    return;
  }
  const turn = ++last;
  unname();
  const from = of.from?.();
  const picture = fileIn(from);
  const width = from?.getBoundingClientRect().width ?? 0;
  delete root.dataset.same;
  delete root.dataset.stays;
  const stood = standing();
  if (from) root.style.setProperty("--cut", getComputedStyle(from).objectPosition);
  name(from);
  root.dataset.move = kind;
  root.style.setProperty("--way", String(of.way ?? 1));
  const make = () => {
    const at = due.indexOf(make);
    if (at < 0) return;
    due.splice(at, 1);
    unname();
    flushSync(change);
    if (due.length === 0) for (const run of then.splice(0)) run();
  };
  due.push(make);
  addEventListener("click", press);
  addEventListener("keydown", key, true);
  const moving = document.startViewTransition(async () => {
    make();
    if (of.ready) await settled(of.ready);
    if (turn !== last) return;
    root.dataset.stays = standing()
      .filter((one) => stood.includes(one))
      .join(" ");
    const to = of.to?.();
    name(to);
    // One picture: the larger of the two is seen all the way, so that it is never blurred.
    if (from && to && (kind === "thing" || (picture && fileIn(to) === picture))) {
      const grows = to.getBoundingClientRect().width > width;
      root.dataset.same = grows ? "new" : "old";
      if (!grows) root.style.setProperty("--cut", getComputedStyle(to).objectPosition);
    }
  });
  running = moving;
  // Another movement took its place: the change is made all the same.
  moving.ready.catch(() => {});
  void moving.finished.finally(() => {
    if (turn !== last) return;
    removeEventListener("click", press);
    removeEventListener("keydown", key, true);
    running = undefined;
    unname();
    for (const own of ["move", "same", "stays"]) delete root.dataset[own];
    for (const own of ["--way", "--cut"]) root.style.removeProperty(own);
    if (missed) requestAnimationFrame(pass);
  });
}
