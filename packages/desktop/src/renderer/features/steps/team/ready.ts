/**
 * The one large movement: the step is ready. Those who made it go small into its tab, and the last
 * picture in their hands grows into what he judges.
 */
import type { RoomFilmResponse } from "@framevise/spec";
import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";
import { move, still } from "../../../shared/ui/move.ts";

const AWAY_MS = 620;
const APART_MS = 70;
/** The page changes once the last of them is all but gone. */
const ALMOST_MS = 160;
const AWAY = "cubic-bezier(0.5, 0, 0.3, 1)";

/** The picture that the page is about, once it shows something. */
const RESULT = ":is(.page-picture:not([data-before]), .see-one[data-on] :is(video, img, canvas))";
const result = () => document.querySelector(`.step ${RESULT}`);
const isThere = () => {
  const one = result();
  if (one instanceof HTMLVideoElement) return one.readyState >= 2;
  return one instanceof HTMLImageElement ? one.complete && one.naturalWidth > 0 : one !== null;
};

/** They fly over the page and its bar, so copies of them do. */
function intoTab(stage: Element, tab: Element): Promise<void> {
  const over = document.createElement("div");
  over.className = "crew-away";
  over.setAttribute("aria-hidden", "true");
  const to = tab.getBoundingClientRect();
  const all = [...stage.querySelectorAll<SVGSVGElement>("ul:not(.crew-gone) .crew")];
  const flights = all.map((figure, i) => {
    const at = figure.getBoundingClientRect();
    const copy = figure.cloneNode(true) as SVGSVGElement;
    copy.style.cssText = `left:${at.x}px;top:${at.y}px;width:${at.width}px;height:${at.height}px`;
    over.append(copy);
    figure.style.visibility = "hidden";
    const x = to.x + to.width / 2 - at.x - at.width / 2;
    const y = to.y + to.height / 2 - at.y - at.height / 2;
    const size = (n: number) => 1 + (22 / at.width - 1) * n;
    const time = { duration: AWAY_MS, delay: APART_MS * i, easing: AWAY, fill: "both" } as const;
    return copy.animate(
      [
        { transform: "none", opacity: 1 },
        {
          transform: `translate(${x * 0.42}px, ${y * 0.66}px) scale(${size(0.5)})`,
          opacity: 1,
          offset: 0.5,
        },
        { opacity: 1, offset: 0.82 },
        { transform: `translate(${x}px, ${y}px) scale(${size(1)})`, opacity: 0 },
      ],
      time,
    ).finished;
  });
  for (const words of stage.querySelectorAll(".crew-words, .crew-says")) {
    words.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 240, fill: "forwards" });
  }
  document.body.append(over);
  void Promise.allSettled(flights).then(() => over.remove());
  const last = AWAY_MS + APART_MS * Math.max(0, all.length - 1);
  return new Promise((gone) => setTimeout(gone, last - ALMOST_MS));
}

const newest = (stage: Element) =>
  [...stage.querySelectorAll(".crew-shot > :last-child")].findLast(
    (one) => one.getBoundingClientRect().width > 0,
  );

/** The round that he is to judge, once the step has one. */
const roundOf = ({ gates }: RoomFilmResponse, gateId: string) => {
  const row = gates.find(({ gate }) => gate.gate_id === gateId);
  return row?.gate.status === "pending" ? row.submission?.shown?.round : undefined;
};

/**
 * The film as the page shows it: when the step becomes ready, the page before stays for the moment in
 * which they leave it. Where nobody stands on it, or he `writes`, nothing waits.
 */
export function useReady(
  detail: RoomFilmResponse,
  gateId: string,
  writes: RefObject<boolean>,
): RoomFilmResponse {
  const ready = roundOf(detail, gateId);
  const [shown, setShown] = useState(ready);
  const last = useRef(detail);
  const waits = ready !== undefined && ready !== shown;
  if (!waits) last.current = detail;
  const stage = useRef<Element | null>(null);
  useLayoutEffect(() => {
    if (!waits) return;
    const moves = !writes.current && !document.hidden && !still();
    stage.current = moves ? document.querySelector(".step .crew-stage[data-told]") : null;
    if (!stage.current) setShown(ready);
  }, [waits, ready, writes]);
  useEffect(() => {
    const { current: page } = stage;
    if (!waits || !page) return;
    let off = false;
    const tab = document.querySelector(".steps-strip [data-here] .step-face");
    void (tab ? intoTab(page, tab) : Promise.resolve()).then(() => {
      if (off) return;
      move("step", () => setShown(ready), {
        from: () => newest(page),
        to: result,
        ready: isThere,
      });
    });
    return () => {
      off = true;
    };
  }, [waits, ready]);
  return last.current;
}
