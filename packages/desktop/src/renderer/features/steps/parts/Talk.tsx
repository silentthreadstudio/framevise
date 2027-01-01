/**
 * One talk between him and the team, in the order of time: what the Director said, what he wrote and
 * how far it got, and ideas that move, one of which he can take.
 */
import type { CameAt, Idea, RoomFilmResponse, SheetAnswer } from "@framevise/spec";
import { type CSSProperties, type ReactNode, useEffect, useRef, useState } from "react";
import { Icon } from "../../../shared/ui/index.ts";
import { reload } from "../../../shared/ui/loads.ts";
import { Picture } from "../../../shared/ui/Picture.tsx";
import { second } from "../../../shared/words.ts";
import { type Comment, STATE_WORDS } from "../comments.ts";
import type { Door } from "../compare/use-stage.tsx";
import { Thumb } from "../Thumb.tsx";
import type { Promised, Said } from "../talk.ts";
import { takenOf } from "../talk.ts";
import { Figure } from "../team/Figure.tsx";
import { TimeLeft } from "../team/TimeLeft.tsx";
import { atWork, memberOf } from "../team/team.ts";
import type { BarState } from "../use-pen.ts";
import { aroundOf } from "../watch/yours.ts";
import { goOn, nobodyWorks } from "../who.ts";
import { CopyKey } from "./CopyKey.tsx";
import { Folded } from "./Folded.tsx";
import { PlacesSaid } from "./Places.tsx";

export function Talk(props: {
  said: readonly Said[];
  detail: RoomFilmResponse;
  url(path: string): string;
  bar: BarState | undefined;
  /** Answers of the sheet's one question that he presses here. */
  asks:
    | { of: readonly SheetAnswer[]; pick: string | undefined; onPick?(id: string): void }
    | undefined;
  see: ((at: CameAt) => void) | undefined;
  /** Plays from one second to another on the page. */
  around: Around;
  /** Opens ideas large on the stage; without one they are seen and heard here. */
  door: Door | undefined;
  onChange(comment: Comment): void;
  onDrop(comment: Comment): void;
  /** He opens or shuts long words. */
  onFold(): void;
}) {
  const { said, detail, url, bar, asks, see, around, door, onChange, onDrop, onFold } = props;
  /** What was there as the talk opened stands; what comes after it comes in. */
  const [there] = useState(() => new Set(said.map(({ key }) => key)));
  return (
    <ol className="talk">
      {said.map((one) =>
        one.kind === "shown" ? (
          <li key={one.key} className="talk-shown" data-last={one.last ? "" : undefined}>
            <By more={one.shown.round > 1 ? `Round ${one.shown.round}` : undefined} />
            {one.shown.say && <p dir="auto">{one.shown.say}</p>}
            {one.asked.length > 0 && (
              <ul className="talk-came">
                {one.asked.map((came) => (
                  <li key={came.number}>
                    <Result
                      of={{ ...came, state: came.done ? "done" : "notdone", at: undefined }}
                      see={undefined}
                    />
                    {came.time !== undefined && see && (
                      <See at={{ time: came.time }} see={see} name={came.what} />
                    )}
                  </li>
                ))}
              </ul>
            )}
            {one.own.length > 0 && (
              <p dir="auto" className="talk-quiet">
                I also changed: {one.own.map(ended).join(" ")}
              </p>
            )}
            {one.shown.weak && (
              <p className="talk-weak" dir="auto">
                <b>Not sure yet:</b> {one.shown.weak}
              </p>
            )}
            {one.shown.ask && (
              <p className="talk-ask" dir="auto">
                {one.shown.ask}
              </p>
            )}
            {one.last && door?.takes && (
              <button
                type="button"
                className="bare see-it"
                aria-pressed={door.takes.on}
                onClick={() => (door.takes?.on ? door.shut() : door.takes?.open())}
              >
                <Icon name={door.takes.on ? "film" : "waves"} />
                {door.takes.on ? "Back to the film" : door.takes.label}
              </button>
            )}
            {one.last && asks && (
              <div className="side-answers">
                {asks.of.map(({ id, title }) => (
                  <button
                    key={id}
                    type="button"
                    className="bare"
                    aria-pressed={asks.pick === id}
                    disabled={!asks.onPick}
                    onClick={() => asks.onPick?.(id)}
                  >
                    {asks.pick === id && <Icon name="done" />}
                    <span dir="auto">{title}</span>
                  </button>
                ))}
              </div>
            )}
          </li>
        ) : one.kind === "mine" ? (
          <Mine
            key={one.key}
            {...{ comment: one.comment, idea: one.idea, tells: one.tells }}
            {...{ detail, url, bar, see, around, door, onChange, onDrop, onFold }}
          />
        ) : (
          <li
            key={one.key}
            className="talk-answer"
            data-comes={there.has(one.key) ? undefined : ""}
          >
            <By agent={one.answer.by} more={one.to ? `To ${one.to}` : undefined} />
            <p dir="auto">{one.answer.words}</p>
            {one.answer.ideas && (
              <Ideas
                ideas={one.answer.ideas}
                taken={takenOf(one.answer.ideas, said)}
                {...{ url, around, door }}
                onTake={bar && bar.at.turn !== "elsewhere" ? bar.take : undefined}
                busy={Boolean(bar?.sending)}
              />
            )}
            {one.promised && (
              <Result
                of={one.promised}
                see={see}
                idle={nobody(detail)}
                door={door}
                note={one.answer.note}
              />
            )}
          </li>
        ),
      )}
    </ol>
  );
}

function Mine(props: {
  comment: Comment;
  idea: Idea | undefined;
  tells: boolean;
  detail: RoomFilmResponse;
  url(path: string): string;
  bar: BarState | undefined;
  see: ((at: CameAt) => void) | undefined;
  around: Around;
  door: Door | undefined;
  onChange(comment: Comment): void;
  onDrop(comment: Comment): void;
  onFold(): void;
}) {
  const {
    comment: one,
    idea,
    tells,
    detail,
    url,
    bar,
    see,
    around,
    door,
    onChange,
    onDrop,
    onFold,
  } = props;
  const { state } = one;
  return (
    <li
      className="talk-mine"
      data-note={one.key}
      data-state={state}
      data-find={one.on?.at.find}
      data-comes={state === "unsent" || state === "sending" ? "" : undefined}
    >
      <div className="mine">
        <p className="mine-where">
          {one.on && !idea && !one.on.at.take && !one.on.also && (
            <Thumb mark={one.on} detail={detail} url={url} />
          )}
          <b dir="auto">
            {one.number}, {idea ? `${one.on?.at.use ? "use" : "on"} “${idea.title}”` : one.where}
          </b>
          {!idea && !one.on?.also && <PlayAround of={one.on} around={around} />}
        </p>
        {one.on?.also && (
          <PlacesSaid
            on={one.on}
            pictures={one.on.pictures ?? []}
            {...{ detail, url }}
            onPlay={
              around &&
              ((time) => {
                const place = aroundOf({ time });
                if (place) around(...place);
              })
            }
          />
        )}
        {one.text && <Folded text={one.text} onFold={onFold} />}
        <p className="mine-state">
          <span className="state-dot" aria-hidden="true" />
          {state === "done" || state === "notdone"
            ? STATE_WORDS.answered
            : (one.went ?? STATE_WORDS[state])}
          {one.before && ", from an earlier round"}
          {state === "unsent" && bar && (
            <span className="mine-keys">
              <button
                type="button"
                className="bare"
                aria-label={`Change comment ${one.number}`}
                onClick={() => onChange(one)}
              >
                Change
              </button>
              <button
                type="button"
                className="bare"
                aria-label={`Delete comment ${one.number}`}
                onClick={() => onDrop(one)}
              >
                Delete
              </button>
            </span>
          )}
        </p>
      </div>
      {tells && (
        <div className="talk-tells">
          <By />
          {state === "answered" ? (
            <p dir="auto">{one.what}</p>
          ) : (
            <Result
              of={{ ...one, state: state === "done" ? "done" : "notdone" }}
              see={see}
              door={door}
              note={one.key}
            />
          )}
        </div>
      )}
    </li>
  );
}

/** What became of what was asked: blue while it is made, green once it can be seen. */
function Result(props: {
  of: Promised;
  see: ((at: CameAt) => void) | undefined;
  /** Nobody works on it: it waits. */
  idle?: boolean;
  door?: Door | undefined;
  /** The comment of his that it is of. */
  note?: string | undefined;
}) {
  const { of, see, idle, door, note } = props;
  if (of.state === "went") return <p className="talk-quiet">{of.went}</p>;
  if (of.state === "now") {
    return (
      <p className="talk-result" data-state={idle ? "waits" : "now"}>
        <span className="state-dot" aria-hidden="true" />
        {idle ? "This waits" : "Being changed now"}
      </p>
    );
  }
  return (
    <div className="talk-result" data-state={of.state}>
      <p dir="auto">
        <b>
          {of.state === "done" && <Icon name="done" />}
          {STATE_WORDS[of.state]}
        </b>{" "}
        {of.why ? [of.what, of.why].map(ended).join(" ") : of.what}
      </p>
      <div className="result-keys">
        {of.at && see && <See at={of.at} see={see} name={of.what ?? ""} />}
        {note && door?.pairs.has(note) && <Compare door={door} note={note} name={of.what ?? ""} />}
      </div>
    </div>
  );
}

/** Two sentences beside each other are two sentences. */
const ended = (words = "") => (/[.!?…]$/.test(words) || !words ? words : `${words}.`);

function See({ at, see, name }: { at: CameAt; see(at: CameAt): void; name: string }) {
  const says = at.time === undefined ? "See it" : `See it at ${second(at.time)}`;
  return (
    <button
      type="button"
      className="bare see-it"
      aria-label={name ? `${says}: ${name}` : says}
      onClick={() => see(at)}
    >
      <Icon name="play" />
      {says}
    </button>
  );
}

/** The place as it was and as it is now; the same press leads back. */
function Compare({ door, note, name }: { door: Door; note: string; name: string }) {
  const on = door.pair === note;
  return (
    <button
      type="button"
      className="bare see-it"
      aria-pressed={on}
      aria-label={on ? undefined : `Before and after${name ? `: ${name}` : ""}`}
      onClick={() => (on ? door.shut() : door.openPair(note))}
    >
      <Icon name={on ? "film" : "pair"} />
      {on ? "Back to the film" : "Before and after"}
    </button>
  );
}

type Around = ((from: number, to: number) => void) | undefined;

/** Plays the place that something is on, with two seconds on both sides of a single second. */
function PlayAround(props: { of: Comment["on"]; around: Around; words?: string }) {
  const { of, around, words } = props;
  const place = of && aroundOf(of);
  if (!place || !around) return null;
  const [from, to] = place;
  return (
    <button
      type="button"
      className="bare play-around"
      data-words={words ? "" : undefined}
      title={of.range ? "Play it" : "Play around it"}
      aria-label={`Play from ${second(from)} to ${second(to)}`}
      onClick={() => around(from, to)}
    >
      <Icon name="play" />
      {words}
    </button>
  );
}

/** Whose words these are. Who is not known is the Director, who speaks for all. */
function By({ agent, more }: { agent?: string | undefined; more?: string | undefined }) {
  const { id, name } = memberOf(agent);
  return (
    <p className="talk-by">
      <Figure who={id} />
      <b>{name}</b>
      {more && <span>{more}</span>}
    </p>
  );
}

const TALL = 1.2;

/** Two or three versions beside each other, playing; one press takes one of them. */
function Ideas(props: {
  ideas: readonly Idea[];
  taken: string | undefined;
  url(path: string): string;
  around: Around;
  door: Door | undefined;
  onTake: ((idea: Idea, words: boolean) => void) | undefined;
  busy: boolean;
}) {
  const { ideas, taken, url, around, door, onTake, busy } = props;
  const [heard, setHeard] = useState<string>();
  const { w = 16, h = 9 } = ideas[0] ?? {};
  const place = ideas[0];
  return (
    <>
      {place?.from !== undefined && place.to !== undefined && (
        <PlayAround
          of={{ at: { step: "cut" }, range: [place.from, place.to] }}
          around={around}
          words={`In your film: ${second(place.from)} to ${second(place.to)}`}
        />
      )}
      <ul
        className="ideas"
        data-wide={w / h > TALL ? "" : undefined}
        style={{ "--ratio": w / h, "--n": ideas.length } as CSSProperties}
      >
        {ideas.map((idea) => (
          <li
            key={idea.id}
            data-idea={idea.id}
            data-on={door?.now.has(idea.id) ? "" : undefined}
            data-taken={taken === idea.id ? "" : undefined}
            data-left={taken !== undefined && taken !== idea.id ? "" : undefined}
          >
            <IdeaPicture
              {...{ idea, url }}
              loud={heard === idea.id && !door}
              rests={(door?.now.size ?? 0) > 0}
              onOpen={door && (() => (door.now.has(idea.id) ? door.shut() : door.open(idea)))}
              on={door?.now.has(idea.id) ?? false}
              onHear={(on) => setHeard(on ? idea.id : undefined)}
            />
            <div className="idea-words">
              <span className="idea-would">
                {idea.suggested && (
                  <>
                    Director’s pick
                    <span className="sr-only">: the Director would take this</span>
                  </>
                )}
              </span>
              <b dir="auto">{idea.title}</b>
              {taken === idea.id ? (
                <p className="idea-yours">
                  <Icon name="done" />
                  Yours
                </p>
              ) : (
                onTake && (
                  <div className="idea-keys">
                    <button
                      type="button"
                      className="bare idea-use"
                      disabled={busy}
                      aria-label={`Use this: ${idea.title}`}
                      onClick={() => onTake(idea, false)}
                    >
                      Use this
                    </button>
                    {taken === undefined && (
                      <button
                        type="button"
                        className="bare idea-but"
                        aria-label={`Use ${idea.title}, but with a change that you write`}
                        onClick={() => {
                          onTake(idea, true);
                          requestAnimationFrame(() =>
                            document.querySelector<HTMLElement>(".bar-write")?.focus(),
                          );
                        }}
                      >
                        Use it, but…
                      </button>
                    )}
                  </div>
                )
              )}
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}

/** It plays without sound while it is seen; pressed, it begins again and is heard. */
function IdeaPicture(props: {
  idea: Idea;
  url(path: string): string;
  loud: boolean;
  onHear(on: boolean): void;
  /** While they play large, the small ones stand still. */
  rests: boolean;
  /** Shows it large on the stage, with those beside it. */
  onOpen: (() => void) | undefined;
  on: boolean;
}) {
  const { idea, url, loud, onHear, rests, onOpen, on } = props;
  const video = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const at = video.current;
    if (!at) return;
    const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const watch = new IntersectionObserver(
      ([one]) => {
        if (one?.isIntersecting && !calm && !rests) at.play().catch(() => {});
        else at.pause();
      },
      { threshold: 0.3 },
    );
    watch.observe(at);
    return () => watch.disconnect();
  }, [rests]);
  const large = onOpen && (
    <span className="idea-sound" aria-hidden="true">
      <Icon name={on ? "small" : "large"} />
    </span>
  );
  if (idea.seconds === undefined && onOpen) {
    return (
      <button
        type="button"
        className="bare idea-picture"
        aria-pressed={on}
        aria-label={`Show ${idea.title} large`}
        onClick={onOpen}
      >
        <Picture src={url(idea.file)} alt="" />
        {large}
      </button>
    );
  }
  if (idea.seconds === undefined) {
    return (
      <span className="idea-picture">
        <Picture src={url(idea.file)} alt={idea.title} />
      </span>
    );
  }
  return (
    <button
      type="button"
      className="bare idea-picture"
      aria-pressed={onOpen ? on : loud}
      title={onOpen && (on ? "Back to the film" : "See it large")}
      aria-label={
        onOpen
          ? `Show ${idea.title} large, beside the others`
          : idea.sound === false
            ? `Play ${idea.title} from its start`
            : loud
              ? `Stop the sound of ${idea.title}`
              : `Play ${idea.title} with its sound`
      }
      onClick={() => {
        if (onOpen) return onOpen();
        const at = video.current;
        if (at && !loud) {
          at.currentTime = 0;
          at.play().catch(() => {});
        }
        onHear(!loud);
      }}
    >
      <video
        ref={video}
        src={url(idea.file)}
        crossOrigin="anonymous"
        muted={!loud}
        // Until its first picture is there the place is seen, and then it comes up in it.
        onLoadedData={({ currentTarget }) => {
          currentTarget.dataset.ready = "";
        }}
        loop
        playsInline
        preload="auto"
        tabIndex={-1}
        onError={reload}
      />
      {large}
      {!onOpen && idea.sound !== false && (
        <span className="idea-sound" aria-hidden="true">
          <Icon name={loud ? "sound" : "muted"} />
        </span>
      )}
    </button>
  );
}

/** Nobody listens and nobody is at work: what he wrote waits. */
const nobody = ({ work }: RoomFilmResponse) =>
  work?.away === true || (work?.director === "away" && atWork(work.helpers).length === 0);

/** Who has his messages now, and what they do with them. */
export function AtIt(props: { detail: RoomFilmResponse; open: number; reads: boolean }) {
  const { detail, open, reads } = props;
  const { work, who: told } = detail;
  const helpers = atWork(work?.helpers);
  if (told?.stopped && helpers.length === 0 && (open > 0 || told.state === "unheard")) {
    return (
      <div className="talk-waits">
        <p role="status" dir="auto">
          {nobodyWorks(told)}
        </p>
        <CopyKey text="go on" />
      </div>
    );
  }
  const lines: { key: string; who: string | undefined; words: ReactNode }[] = helpers.map(
    ({ agent, task, since }) => ({
      key: `${agent} ${since}`,
      who: agent,
      words: task || "At work",
    }),
  );
  if (lines.length === 0 && open > 0 && work?.director !== "away") {
    if (!reads && work?.director !== "working") return null;
    lines.push({ key: "director", who: undefined, words: "Has your message and thinks" });
  }
  if (lines.length === 0) {
    if (open === 0) return <TimeLeft detail={detail} />;
    if (work?.director !== "away") return null;
    return (
      <div className="talk-waits">
        <p role="status">Nobody reads this now. {goOn(told)}, and your team has it.</p>
        <CopyKey text="go on" />
      </div>
    );
  }
  return (
    <>
      <ul className="at-it" aria-label="At work now">
        {lines.slice(0, 3).map(({ key, who, words }, i) => {
          const { id, name } = memberOf(who);
          return (
            <li key={key}>
              <Figure who={id} works at={i} />
              <span>
                <b>{name}</b> <span dir="auto">{words}</span>
              </span>
            </li>
          );
        })}
      </ul>
      <TimeLeft detail={detail} />
    </>
  );
}
