/**
 * The panel of comments, at the right and full height: round by round what he wrote, on what, and
 * what came of it, the newest at the foot beside the field. The page moves over for it.
 */
import { type CameAt, ROOM_TEXT_MAX, STEP_NAMES } from "@framevise/spec";
import {
  type ContextType,
  type KeyboardEvent,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
} from "react";
import { createPortal } from "react-dom";
import { type Mark, orderChanges, writeMark } from "../../../shared/review/draft.ts";
import { Icon } from "../../../shared/ui/index.ts";
import { clock } from "../../../shared/words.ts";
import { markWhere, type Round, STATE_WORDS } from "../comments.ts";
import { pickOf, question, struck } from "../model.ts";
import { brief, orderOf, reorder, undo } from "../plan/order.ts";
import { Thumb } from "../Thumb.tsx";
import { Keys } from "./Keys.tsx";
import { type Action, Actions } from "./Menu.tsx";
import type { RoomContext } from "./room.ts";
import type { Main, StepBarProps, Suggestion } from "./StepBar.tsx";

export function Panel(
  props: StepBarProps & {
    rounds: readonly Round[];
    keys: readonly Main[];
    room: NonNullable<ContextType<typeof RoomContext>>;
    field: RefObject<HTMLTextAreaElement | null>;
    writing: boolean;
    /** It came by itself: the keyboard stays where it is. */
    quiet: boolean;
    trouble: string | undefined;
    alert: boolean;
    suggestions: { items: readonly Suggestion[]; at: number } | undefined;
    close(): void;
    onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>): void;
  },
) {
  const { bar, back, detail, rounds, keys, room, field, suggestions, selected, actions } = props;
  const { step, client, version } = room;
  const thread = useRef<HTMLDivElement>(null);
  const url = (path: string) => client.mediaUrl(detail.film, path, version);
  const draft = bar?.draft;
  const writing = draft?.writing;
  const row = detail.gates.find(({ gate }) => gate.stage === step);
  const sheet = row?.submission?.shown?.sheet ?? { say: "" };
  const asksNow = row?.gate.status === "pending" && !back && bar?.at.turn === "answer";

  // The newest is beside the field: a new one is in view, and so is what came of one.
  const length = rounds.flatMap(({ comments }) => comments.map(({ state }) => state)).join();
  // biome-ignore lint/correctness/useExhaustiveDependencies: when one comes or gets further
  useLayoutEffect(() => {
    const at = thread.current;
    if (!at) return;
    at.scrollTop = at.scrollHeight;
    // The one he has just kept is seen whole, also where something stands after it.
    [...at.querySelectorAll("li[data-state=unsent]")].at(-1)?.scrollIntoView({ block: "nearest" });
  }, [length]);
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
  const empty = rounds.length === 0 && changes.length === 0 && rows.length === 0;
  const label = writing
    ? `${bar?.numbers.get(writing.key) ?? 1}, ${markWhere(writing, sheet, draft?.order)}`
    : undefined;
  const onThing = writing && markWhere(writing, sheet, draft?.order) !== "on all of it";
  const ask = sheet.ask && sheet.answers ? sheet.answers : undefined;

  /** The Director's question and doubt came with the round on screen: what he says to it is after. */
  const director = (ask || sheet.weak) && !back && (
    <section className="side-director" aria-label="From the Director">
      {ask && draft && (
        <>
          <h3>The Director asks</h3>
          <p dir="auto">{question(step, sheet)}</p>
          <div className="side-answers">
            {ask.map(({ id, title }) => (
              <button
                key={id}
                type="button"
                className="bare"
                aria-pressed={pickOf(step, sheet, draft) === id}
                disabled={!asksNow}
                onClick={() => bar?.update((d) => ({ ...d, pick: id }))}
              >
                {pickOf(step, sheet, draft) === id && <Icon name="done" />}
                <span dir="auto">{title}</span>
              </button>
            ))}
          </div>
        </>
      )}
      {sheet.weak && (
        <>
          <h3>The Director is not sure</h3>
          <p dir="auto">{sheet.weak}</p>
        </>
      )}
    </section>
  );
  const last = row?.submission?.shown?.round ?? 0;
  const says = rounds.find(({ round }) => round >= last)?.round;

  const panel = (
    <aside id="side" className="side" aria-label="Your comments">
      <header className="side-head">
        <h2 ref={head} tabIndex={-1}>
          {back ? `Your comments on ${STEP_NAMES[step]}` : "Your comments"}
        </h2>
        <button type="button" className="bare side-close" onClick={props.close}>
          Close
          <Icon name="no" />
        </button>
      </header>
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: it scrolls, so the keyboard reaches it */}
      <section ref={thread} className="side-thread" tabIndex={0} aria-label="The rounds">
        <div className="side-rounds">
          {empty && !ask && !sheet.weak && (
            <p className="side-empty">
              {back
                ? "You wrote no comment on this step."
                : "Write below, or press a thing on the page to write about it."}
            </p>
          )}
          {rounds.map((round) => (
            <section key={round.round} className="side-round" aria-label={`Round ${round.round}`}>
              {(rounds.length > 1 || round.round > 1) && (
                <h3>
                  Round {round.round}
                  {round.when && `, ${time(round.when)}`}
                </h3>
              )}
              {round.asked.length > 0 && (
                <div className="side-asked">
                  <h4>What came of it</h4>
                  <ul>
                    {round.asked.map((one) => (
                      <li
                        key={one.number}
                        className="theirs"
                        data-state={one.done ? "done" : "notdone"}
                      >
                        <p className="theirs-state">
                          {one.done && <Icon name="done" />}
                          {one.number}, {one.done ? "done" : "not done"}
                        </p>
                        <p dir="auto">{one.what}</p>
                        {one.why && <p dir="auto">{one.why}</p>}
                        <See at={one.time === undefined ? undefined : one} see={props.see} />
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {round.own.length > 0 && (
                <div className="side-own">
                  <h4>I also changed</h4>
                  {round.own.map((one) => (
                    <p key={one} dir="auto">
                      {one}
                    </p>
                  ))}
                </div>
              )}
              {round.round === says && director}
              <ul>
                {round.comments.map((one) => (
                  <li key={one.key} data-state={one.state}>
                    <div className="mine">
                      <p className="mine-where">
                        {one.on && <Thumb mark={one.on} detail={detail} url={url} />}
                        <b dir="auto">
                          {one.number}, {one.where}
                        </b>
                      </p>
                      <p className="mine-text" dir="auto">
                        {one.text}
                      </p>
                      <p className="mine-state">
                        {one.state === "done" || one.state === "notdone" ? null : (
                          <>
                            <span className="state-dot" aria-hidden="true" />
                            {one.went ?? STATE_WORDS[one.state]}
                            {one.before && ", from an earlier round"}
                          </>
                        )}
                        {one.state === "unsent" && bar && (
                          <span className="mine-keys">
                            {one.mark && (
                              <button
                                type="button"
                                className="bare"
                                aria-label={`Change comment ${one.number}`}
                                onClick={() => bar.edit(one.mark as Mark)}
                              >
                                Change
                              </button>
                            )}
                            <button
                              type="button"
                              className="bare"
                              aria-label={`Delete comment ${one.number}`}
                              onClick={() => {
                                if (one.mark) drop(one.mark);
                                else
                                  bar.update((d) => ({
                                    ...d,
                                    earlier: d.earlier.filter(({ key }) => key !== one.key),
                                  }));
                                field.current?.focus({ preventScroll: true });
                              }}
                            >
                              Delete
                            </button>
                          </span>
                        )}
                      </p>
                    </div>
                    {(one.what || one.state === "done" || one.state === "notdone") && (
                      <div className="theirs" data-state={one.state}>
                        <p className="theirs-state">
                          {one.state === "done" && <Icon name="done" />}
                          {STATE_WORDS[one.state]}
                        </p>
                        {one.what && <p dir="auto">{one.what}</p>}
                        {one.why && <p dir="auto">{one.why}</p>}
                        <See at={one.at} see={props.see} />
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          ))}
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
          {says === undefined && director}
        </div>
      </section>
      <div className="side-foot">
        {props.trouble && (
          <p className="box-trouble" role={props.alert ? "alert" : "status"}>
            {props.trouble}
          </p>
        )}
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
            <div className="composer" data-writing={props.writing ? "" : undefined}>
              {writing && onThing && (
                <p className="composer-on">
                  <Thumb mark={writing} detail={detail} url={url} />
                  <b dir="auto">{label}</b>
                  {selected.onWider && (
                    <button
                      type="button"
                      className="bare composer-wider"
                      title="Write on more than this"
                      aria-label="Write on more than this"
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={selected.onWider}
                    >
                      <Icon name="no" />
                    </button>
                  )}
                </p>
              )}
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
            <p id="side-hint" className="side-hint" data-shown={props.writing ? "" : undefined}>
              Press a button below to send it. Enter keeps it here and starts the next one.
            </p>
            <p className="sr-only" role="status">
              {suggestions ? `Return: ${suggestions.items[suggestions.at]?.label}` : ""}
            </p>
            {actions.length > 0 && (
              <div className="side-actions">
                <Actions actions={actions as Action[]} />
                <span dir="auto">on {selected.name}</span>
              </div>
            )}
          </>
        )}
        {back && <p className="box-quiet">Nothing changes here.</p>}
        <Keys keys={keys} />
      </div>
    </aside>
  );
  // It stands beside the page, outside of it; where there is no document it is read in place.
  return typeof document === "undefined" ? panel : createPortal(panel, document.body);
}

function See(props: { at: CameAt | undefined; see: ((at: CameAt) => void) | undefined }) {
  const { at, see } = props;
  if (!at || !see) return null;
  return (
    <button type="button" className="bare see-it" onClick={() => see(at)}>
      {at.time === undefined ? "See it" : `See it at ${clock(at.time)}`}
    </button>
  );
}

const time = (at: string) =>
  new Date(at).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
