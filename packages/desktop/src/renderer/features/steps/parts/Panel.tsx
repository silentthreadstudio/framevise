/**
 * You and the team, at the right and full height: the talk, the newest at the foot beside the one
 * field and the one Send, and beside that the yes of the step. The page moves over for it.
 */
import { ROOM_TEXT_MAX, STEP_NAMES } from "@framevise/spec";
import {
  type ContextType,
  type KeyboardEvent,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
} from "react";
import { createPortal } from "react-dom";
import { bringBack, type Mark, orderChanges, writeMark } from "../../../shared/review/draft.ts";
import { Icon } from "../../../shared/ui/index.ts";
import { type Comment, markWhere } from "../comments.ts";
import { areWays, isWatched, pickOf, struck } from "../model.ts";
import { brief, orderOf, reorder, undo } from "../plan/order.ts";
import { Thumb } from "../Thumb.tsx";
import type { Said } from "../talk.ts";
import { type Arrived, Arrives } from "./Box.tsx";
import { Keys } from "./Keys.tsx";
import { Over } from "./Over.tsx";
import { Places } from "./Places.tsx";
import type { RoomContext } from "./room.ts";
import type { Main, StepBarProps, Suggestion } from "./StepBar.tsx";
import { Suggest } from "./Suggest.tsx";
import { AtIt, Talk } from "./Talk.tsx";
import type { Suggested } from "./use-suggest.ts";

/** He is at the foot of it, where the newest comes. */
const isLow = (at: HTMLElement) => at.scrollHeight - at.scrollTop - at.clientHeight < 40;

export function Panel(
  props: StepBarProps & {
    said: readonly Said[];
    /** How many of his messages are still open. */
    open: number;
    arrived: Arrived | undefined;
    suggest: Suggested | undefined;
    keys: readonly Main[];
    room: NonNullable<ContextType<typeof RoomContext>>;
    field: RefObject<HTMLTextAreaElement | null>;
    writing: boolean;
    /** It came by itself: the keyboard stays where it is. */
    quiet: boolean;
    trouble: string | undefined;
    suggestions: { items: readonly Suggestion[]; at: number } | undefined;
    close(byHand?: boolean): void;
    onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>): void;
  },
) {
  const { bar, back, detail, said, open, keys, room, field, suggestions, selected, actions } =
    props;
  const { step, client, version } = room;
  const thread = useRef<HTMLDivElement>(null);
  const url = (path: string) => client.mediaUrl(detail.film, path, version);
  const draft = bar?.draft;
  const writing = draft?.writing;
  const row = detail.gates.find(({ gate }) => gate.stage === step);
  const sheet = row?.submission?.shown?.sheet ?? { say: "" };
  const asksNow = row?.gate.status === "pending" && !back && bar?.at.turn === "answer";

  // The newest is beside the field. Who has gone up to read stays where he reads.
  const length = said
    .map((one) =>
      one.kind === "mine" ? one.comment.state : one.kind === "answer" ? one.promised?.state : "",
    )
    .join();
  const low = useRef(true);
  const wasAt = useRef(0);
  const mineNow = said.filter(({ kind }) => kind === "mine").length;
  const had = useRef(mineNow);
  const told = useRef(said.at(-1)?.key);
  // biome-ignore lint/correctness/useExhaustiveDependencies: when one comes or gets further
  useLayoutEffect(() => {
    const at = thread.current;
    if (!at) return;
    const last = said.at(-1);
    const news = last && last.key !== told.current && last.kind !== "mine";
    const said_ = news ? at.querySelector<HTMLElement>(".talk > li:last-child") : null;
    // What he has just written himself is always seen.
    if (mineNow > had.current) at.scrollTop = at.scrollHeight;
    else if (low.current && said_) {
      // An answer is read from its first word: a tall one does not push that out of sight.
      const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
      const above = said_.getBoundingClientRect().top - at.getBoundingClientRect().top;
      const most = at.scrollHeight - at.clientHeight;
      const top = Math.min(most, at.scrollTop + above - 12);
      low.current = top >= most - 1;
      at.scrollTo({ top, behavior: calm ? "auto" : "smooth" });
    } else if (low.current) at.scrollTop = at.scrollHeight;
    had.current = mineNow;
    told.current = last?.key;
  }, [length]);
  // It grows by a picture that has come, or by who is at work: the foot stays at the foot.
  useEffect(() => {
    const at = thread.current;
    const inside = at?.firstElementChild;
    if (!at || !inside) return;
    const size = new ResizeObserver(() => {
      if (low.current) at.scrollTop = at.scrollHeight;
    });
    size.observe(inside);
    size.observe(at);
    return () => size.disconnect();
  }, []);
  // With no field of its own the keyboard comes to the panel.
  const head = useRef<HTMLHeadingElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, as it opens
  useEffect(() => {
    if (!props.quiet && (!field.current || !writing)) head.current?.focus({ preventScroll: true });
  }, []);
  // What he sent with a button that is gone now leaves the keyboard in the field.
  // biome-ignore lint/correctness/useExhaustiveDependencies: when one comes or gets further
  useEffect(() => {
    if (document.activeElement === document.body) field.current?.focus({ preventScroll: true });
  }, [length]);

  const changes = sheet.moments && draft ? orderChanges(draft) : [];
  const rows = (draft?.marks ?? []).filter(({ was }) => was !== undefined);
  const drop = (mark: Mark) => bar?.update((d) => writeMark(d, { ...mark, text: "" }));
  const ask = sheet.ask && sheet.answers ? sheet.answers : undefined;
  /** What is chosen by its picture is chosen on the page. */
  const asks =
    ask && draft && !back && !isWatched(step) && !areWays(sheet)
      ? {
          of: ask,
          pick: pickOf(step, sheet, draft),
          ...(asksNow ? { onPick: (id: string) => bar?.update((d) => ({ ...d, pick: id })) } : {}),
        }
      : undefined;
  const onDrop = (one: Comment) => {
    if (one.mark) drop(one.mark);
    else bar?.update((d) => ({ ...d, earlier: d.earlier.filter(({ key }) => key !== one.key) }));
    field.current?.focus({ preventScroll: true });
  };
  const onChange = (one: Comment) => {
    if (one.mark) return bar?.edit(one.mark);
    // Words about a round before are on the whole of what is there now.
    const mark = draft && bringBack(draft, one.key).marks?.find(({ key }) => key === one.key);
    if (!mark) return;
    bar?.update((d) => bringBack(d, one.key));
    bar?.edit(mark);
  };
  /** What he opens to read stays where it is, and the talk grows under it. */
  const onFold = () => {
    const at = thread.current;
    if (!at) return;
    low.current = false;
    // The browser would hold on to what stands under his words, and push them up.
    at.style.overflowAnchor = "none";
    requestAnimationFrame(() => {
      low.current = isLow(at);
      requestAnimationFrame(() => {
        at.style.overflowAnchor = "";
      });
    });
  };
  const reads = said.some((one) => one.kind === "mine" && one.comment.state === "onit");

  const panel = (
    <aside id="side" className="side" aria-label="You and the team">
      <header className="side-head">
        <h2 ref={head} tabIndex={-1}>
          {back ? `You and the team, ${STEP_NAMES[step]}` : "You and the team"}
        </h2>
        <button
          type="button"
          className="bare side-close"
          onClick={(event) => props.close(event.detail > 0)}
        >
          Close
          <Icon name="no" />
        </button>
      </header>
      <section
        ref={thread}
        className="side-thread"
        // biome-ignore lint/a11y/noNoninteractiveTabindex: it scrolls, so the keyboard reaches it
        tabIndex={0}
        aria-label="What was said"
        onScroll={({ currentTarget: at }) => {
          // Only he goes up. Less room for the talk leaves him at its foot, which then follows.
          if (isLow(at)) low.current = true;
          else if (at.scrollTop < wasAt.current) low.current = false;
          wasAt.current = at.scrollTop;
        }}
      >
        <div className="side-rounds" aria-live="polite">
          {said.length === 0 && (
            <p className="side-empty">
              {back
                ? "You wrote nothing on this step."
                : "Write below, or press a thing on the page to write about it."}
            </p>
          )}
          <Talk
            {...{ said, detail, url, asks, onChange, onDrop }}
            onFold={onFold}
            bar={back ? undefined : bar}
            see={props.see}
            around={props.around}
            door={props.door}
          />
          {draft && bar && (changes.length > 0 || rows.length > 0) && (
            <section className="side-changes" aria-label="Changes you made">
              <h3>Changes you made, not sent yet</h3>
              <ul>
                {changes.map((change) => {
                  const { on, now } = brief(change);
                  return (
                    <li key={`${change.what}-${change.of}`}>
                      <p dir="auto">
                        <strong>{on}</strong> {now}
                      </p>
                      <button
                        type="button"
                        className="bare"
                        aria-label={`Undo: ${on}, ${now}`}
                        onClick={() =>
                          bar.update((d) =>
                            sheet.moments
                              ? reorder(d, sheet.moments, undo(orderOf(d, sheet.moments), change))
                              : d,
                          )
                        }
                      >
                        Undo
                      </button>
                    </li>
                  );
                })}
                {rows.map((mark) => (
                  <li key={mark.key}>
                    <p dir="auto">
                      <strong>{mark.on}</strong>{" "}
                      <s>
                        <span className="sr-only">not </span>
                        {struck(mark.was ?? "", mark.text)}
                      </s>{" "}
                      {mark.text}
                    </p>
                    <button
                      type="button"
                      className="bare"
                      aria-label={`Undo: ${mark.on}, ${mark.text}`}
                      onClick={() => drop(mark)}
                    >
                      Undo
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {!back && <AtIt detail={detail} open={props.open} reads={reads} />}
          {!back && <Suggest of={props.suggest} />}
        </div>
      </section>
      <div className="side-foot">
        {props.trouble && (
          <p className="box-trouble" role="alert">
            {props.trouble}
          </p>
        )}
        <Arrives
          of={
            props.arrived && {
              ...props.arrived,
              // Its key goes away with it: Enter is about his words again.
              see: () => {
                props.arrived?.see();
                field.current?.focus({ preventScroll: true });
              },
            }
          }
        />
        {bar && !back && (
          <>
            {suggestions && (
              <div className="understood" role="listbox" aria-label="What to do with it">
                {suggestions.items.map((one, i) => (
                  <button
                    key={one.label}
                    type="button"
                    role="option"
                    id={`understood-${i}`}
                    className="bare menu-item"
                    aria-selected={i === suggestions.at}
                    tabIndex={-1}
                    // The field keeps the keyboard.
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={one.onPress}
                  >
                    <Icon name={one.icon} />
                    {one.label}
                  </button>
                ))}
              </div>
            )}
            <Over
              {...{ writing, selected, actions }}
              thumb={
                writing &&
                writing.time === undefined &&
                !writing.at.idea &&
                !writing.at.take && <Thumb mark={writing} detail={detail} url={url} />
              }
              where={writing && markWhere(writing, sheet, draft?.order)}
            />
            {writing && !writing.at.idea && !writing.range && (
              <Places {...{ bar, writing, detail, url }} />
            )}
            <div className="composer" data-writing={props.writing ? "" : undefined}>
              <textarea
                ref={field}
                className="bar-text bar-write"
                rows={2}
                value={writing?.text ?? ""}
                placeholder={props.asks}
                aria-label={props.asks}
                aria-describedby="side-hint"
                aria-activedescendant={suggestions ? `understood-${suggestions.at}` : undefined}
                maxLength={ROOM_TEXT_MAX}
                onChange={(event) => {
                  if (!bar.draft.writing) bar.start();
                  bar.type(event.target.value);
                }}
                onKeyDown={props.onKeyDown}
              />
            </div>
            <p className="sr-only" role="status">
              {suggestions ? `Return: ${suggestions.items[suggestions.at]?.label}` : ""}
            </p>
          </>
        )}
        <Keys keys={keys} />
        {props.later && <p className="side-later">{props.later}</p>}
        {bar && !back && (
          <p className="side-hint" data-writes={props.writing ? "" : undefined}>
            <span id="side-hint">Enter adds it. Nothing is sent yet.</span>
            {!props.writing && open > 0 && (
              <span className="side-open">
                {open === 1 ? "1 message is still open" : `${open} messages are still open`}
              </span>
            )}
          </p>
        )}
      </div>
    </aside>
  );
  // It stands beside the page, outside of it; where there is no document it is read in place.
  return typeof document === "undefined" ? panel : createPortal(panel, document.body);
}
