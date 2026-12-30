/** Pictures beside each other, all as large as the place allows, each with its words under it. */
import { type ReactNode, type RefObject, useLayoutEffect, useRef, useState } from "react";
import { fit } from "./sets.ts";

const GAP = 24;
const FOOT = 58;
const COMES_MS = 420;

export interface Card {
  key: string;
  picture: ReactNode;
  words: ReactNode;
  picked?: boolean | undefined;
  /** It is less than the others now, for one of them is picked. */
  left?: boolean | undefined;
}

export function Board(props: {
  name: string;
  ratio: number;
  cards: readonly Card[];
  /** They lie on each other, and this divides them. */
  line?: ReactNode;
  /** Their pictures are not there yet: the film stays until they are. */
  waits: boolean;
  /** Where a card comes from on screen: a small picture of it, or the film. */
  origin(key: string): DOMRect | undefined;
}) {
  const { name, ratio, cards, origin, waits, line } = props;
  const board = useRef<HTMLUListElement>(null);
  const [size, setSize] = useState<{ w: number; h: number }>();
  useLayoutEffect(() => {
    const at = board.current?.parentElement;
    if (!at) return;
    const read = () => setSize({ w: at.clientWidth, h: at.clientHeight });
    read();
    const watch = new ResizeObserver(read);
    watch.observe(at);
    return () => watch.disconnect();
  }, []);
  const laid = size && fit({ n: line ? 1 : cards.length, ratio, ...size, gap: GAP, foot: FOOT });
  useComing(board, cards.map(({ key }) => key).join(" "), laid !== undefined && !waits, origin);
  return (
    <ul
      ref={board}
      className="board"
      data-line={line ? "" : undefined}
      data-waits={waits ? "" : undefined}
      aria-label={name}
      style={
        laid && {
          gridTemplateColumns: `repeat(${laid.columns}, ${laid.w}px)`,
          gap: GAP,
          ["--ratio" as string]: ratio,
        }
      }
    >
      {cards.map(({ key, picture, words, picked, left }) => (
        <li
          key={key}
          data-card={key}
          data-picked={picked ? "" : undefined}
          data-left={left ? "" : undefined}
        >
          <div className="board-picture">{picture}</div>
          <div className="board-words">{words}</div>
        </li>
      ))}
      {line && <li className="board-over">{line}</li>}
    </ul>
  );
}

/** They grow out of where he saw them last. */
function useComing(
  board: RefObject<HTMLElement | null>,
  key: string,
  there: boolean,
  origin: (key: string) => DOMRect | undefined,
) {
  const from = useRef(origin);
  from.current = origin;
  // biome-ignore lint/correctness/useExhaustiveDependencies: once for each set of cards
  useLayoutEffect(() => {
    if (!there || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    for (const card of board.current?.querySelectorAll<HTMLElement>("[data-card]") ?? []) {
      const picture = card.firstElementChild as HTMLElement;
      const to = picture.getBoundingClientRect();
      const was = from.current(card.dataset.card ?? "");
      const words = card.lastElementChild as HTMLElement;
      words.animate([{ opacity: 0 }, { opacity: 0, offset: 0.5 }, { opacity: 1 }], COMES_MS);
      if (!was?.width || !to.width) {
        picture.animate([{ opacity: 0, scale: "0.96" }, {}], { duration: 240, easing: "ease-out" });
        continue;
      }
      const x = was.x + was.width / 2 - (to.x + to.width / 2);
      const y = was.y + was.height / 2 - (to.y + to.height / 2);
      picture.animate(
        [{ transform: `translate(${x}px, ${y}px) scale(${was.width / to.width})` }, {}],
        { duration: COMES_MS, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" },
      );
    }
  }, [key, there]);
}
