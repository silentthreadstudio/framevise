/** From one page to another: which way it goes, and the picture that both of them have. */
import { STEP_IDS, type StepId } from "@framevise/spec";
import { move } from "../shared/ui/move.ts";
import type { Route } from "./route.ts";

const filmIn = (gateId: string) => gateId.split(".")[0];
const at = (gateId: string) => STEP_IDS.indexOf(gateId.split(".").slice(1).join(".") as StepId);

/** Forward into a film and to a later step of it; back to an earlier one, and out of it. */
export function wayTo(from: string | null, to: string | null): 1 | -1 {
  if (to === null) return -1;
  return from !== null && filmIn(from) === filmIn(to) && at(to) < at(from) ? -1 : 1;
}

/** One that shows something by now: a clip has its picture, and it is not held back. */
function seen(of: Element | null | undefined): Element | undefined {
  if (!of?.checkVisibility({ opacityProperty: true })) return undefined;
  const there =
    of instanceof HTMLVideoElement
      ? of.readyState >= 2
      : of instanceof HTMLImageElement
        ? of.complete && of.naturalWidth > 0
        : true;
  return there ? of : undefined;
}
const PICTURE = [
  ".page-picture:not([data-before])",
  ".done-play :is(video, img)",
  ".see-one[data-on] :is(video, img, canvas)",
].join();
const pictures = () => [...document.querySelectorAll(`.screens :is(${PICTURE})`)];
const ofPage = () => pictures().find(seen);
const inPlace = (film: string | undefined, gateId?: string) =>
  seen(
    document.querySelector(
      gateId
        ? `:is(.steps-strip, .films-grid) [data-gate="${CSS.escape(gateId)}"] :is(img, video)`
        : `.films-grid [data-gate^="${CSS.escape(`${film}.`)}"] :is(img, video)`,
    ),
  );

/** So long the page waits also for what it can do without at first. */
const PICTURES_MS = 220;

/** The new page is there, with its picture where it has one. */
function ready(waited: number): boolean {
  const screens = document.querySelector(".screens");
  if (!screens?.firstElementChild || screens.querySelector(".step-soon, .page[data-reads]")) {
    return false;
  }
  if (waited > PICTURES_MS) return true;
  // A clip shows nothing before its first picture.
  if (pictures().length > 0 && !ofPage()) return false;
  return [...screens.querySelectorAll("img")].every(
    (one) =>
      one.complete || !one.checkVisibility() || one.getBoundingClientRect().top > innerHeight,
  );
}

/** Goes to a gate, or to all films, in one movement. */
export function go(route: Route, to: string | null): void {
  const from = route.current();
  if (from === to) return;
  const film = from === null ? undefined : filmIn(from);
  move(from === null || to === null ? "film" : "step", () => route.open(to), {
    way: wayTo(from, to),
    from: () => (to === null ? ofPage() : inPlace(undefined, to)),
    to: () => (to === null ? inPlace(film) : ofPage()),
    ready: (waited) => ready(waited) && (to !== null || !film || inPlace(film) !== undefined),
  });
}
