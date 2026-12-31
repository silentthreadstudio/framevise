/**
 * Look: the same seconds in two or three looks, playing together. One is large, the others play
 * small in the strip. He chooses one, and may take its movement, letters or colours from another.
 * To write a note picks nothing.
 */
import type { LookPart, SheetAnswer, SoundLane } from "@framevise/spec";
import { type CSSProperties, useRef, useState } from "react";
import type { Player as Playing } from "../../../shared/player/transport.ts";
import { useNumberKeys } from "../../../shared/review/number-keys.ts";
import { lasts } from "../../../shared/words.ts";
import { useHeading } from "../Around.tsx";
import { threadOf } from "../comments.ts";
import { useStage } from "../compare/use-stage.tsx";
import type { Every } from "../layers/every.ts";
import { Frames, usePicked, type Way, Ways, Which } from "../layers/Frames.tsx";
import { goesInto, letterOf, mixSays, mixWords } from "../mix.ts";
import { question } from "../model.ts";
import { widen } from "../page/area.ts";
import { StripClip } from "../page/StripClip.tsx";
import { type PageProps, parted, useShown } from "../page/shown.ts";
import { Head } from "../page/Words.tsx";
import { Page } from "../parts/Page.tsx";
import { Adding } from "../parts/Places.tsx";
import { pointOut } from "../parts/point-out.ts";
import { type Doing, StepBar } from "../parts/StepBar.tsx";
import { Strip } from "../parts/Strip.tsx";
import { GENERAL } from "../parts/topic.ts";
import { useTopics } from "../parts/use-topics.ts";
import { Say } from "../Say.tsx";
import { talkOf } from "../talk.ts";
import { useArrival } from "../use-arrival.ts";
import { type Item, isClip, itemsOf, REST_AT, ratioOf, useClips } from "../use-clips.tsx";
import { Player } from "../watch/Player.tsx";
import { Now } from "../watch/Selected.tsx";
import { useLanes } from "../watch/use-lanes.ts";
import { aroundOf, pinsOf, stretchesOf } from "../watch/yours.ts";
import { Mix } from "./Mix.tsx";

const COUNTS = ["one", "two", "three"];
const NO_SCENES: [] = [];
/** Up to so many seconds a clip without a sound is judged by eye alone, and needs no tracks. */
const SHORT = 12;

export function Look(props: PageProps) {
  const { step, detail, pen, row, draft, update, bar, back } = props;
  const of = useShown(props);
  const { sheet, round, decision, source, files, answers, pick, onPick, notes } = of;
  const items = itemsOf(answers, files, round);
  /** The one that is large where he has picked none, and where nothing can be picked any more. */
  const [looked, setLooked] = useState<string>();
  const shown =
    items.find(({ key }) => key === (onPick ? (looked ?? pick) : (looked ?? decision?.pick))) ??
    items[0];
  const at = Math.max(
    0,
    answers.findIndex(({ id }) => id === shown?.key),
  );
  const answer = answers[at];
  const instead = useRef<Playing>(undefined);
  const clips = useClips({
    ...{ step, round, items, source, pen, notes, instead },
    inView: ({ key }) => key === shown?.key,
    first: shown?.key,
    chosen: shown?.key,
    timed: true,
    begins: !draft.writing,
  });
  const several = answers.length > 1;
  const choose = (id: string) => {
    setLooked(id);
    onPick?.(id);
    clips.hear(id);
  };
  const card = useRef<HTMLDivElement>(null);
  useNumberKeys(
    card,
    answers.map(({ id }) => id),
    choose,
  );
  /** A look goes by the first part of its title, where it has two. */
  const plain = answers.map((one) => ({ ...one, title: parted(one.title)[0] }));
  const mix = decision ? decision.mix : draft.mix;
  const [mixing, setMixing] = useState(false);
  const [told, setTold] = useState(false);
  const before = row.earlier?.at(-1)?.shown?.sheet.answers;
  const fresh = (one: SheetAnswer) =>
    before !== undefined && !before.some(({ id, title }) => id === one.id && title === one.title);
  const heading = useHeading(round);
  const arrival = useArrival();
  const [name, rest] = parted(answer?.title ?? question(step, sheet));
  const letter = letterOf(at);
  const says = mixSays(plain, pick, mix);
  const given = goesInto(answers, pick, mix, at);
  const ratio = ratioOf(shown);
  const writing = draft.writing;
  /** His words are open or half written: the bar says what they are about, and may widen it. */
  const about = writing && (writing.text.trim() || bar?.open) ? writing : undefined;

  const read = (text: string): Doing | undefined => {
    if (!several || !onPick || !answer) return undefined;
    const found =
      /^\s*(?:take|use|with)\s+(?:the\s+)?(movement|letters|colou?rs)\s+(?:of|from)\s+(.+?)\s*\.?\s*$/i.exec(
        text,
      );
    if (!found) return undefined;
    const [, word = "", whose = ""] = found;
    const part: LookPart = word.toLowerCase().startsWith("colo")
      ? "colours"
      : (word.toLowerCase() as LookPart);
    const from = answers.findIndex(
      ({ title }, i) =>
        whose.toUpperCase() === letterOf(i) ||
        parted(title)[0].toLowerCase() === whose.toLowerCase(),
    );
    const other = answers[from];
    const own = pick ?? answer.id;
    if (!other || other.id === own) return undefined;
    return {
      says: `Take the ${part} of ${letterOf(from)}`,
      icon: "mix",
      verb: "Take it",
      run: () => update((d) => ({ ...d, pick: own, mix: { ...d.mix, [part]: other.id } })),
    };
  };

  /** To mix needs one to mix into: the one he picked, else the one that is large. */
  const based = (d: { pick?: string }) => {
    const base = d.pick ?? shown?.key;
    return base ? { pick: base } : {};
  };
  const open = mixing && answer !== undefined;
  const mixLabel =
    answers.length === 2 ? "Mix A and B" : answers.length > 2 ? "Mix them" : undefined;
  const mixed = mixWords(answers, pick ?? shown?.key, mix);
  const marks = pen.write && !decision && !back && shown;
  const [way, setWay] = useState<Way>("video");
  const [every, setEvery] = useState<Every>("all");
  const { lanes, pictures } = useLanes(source, shown);
  const canFrame = shown !== undefined && clips.clipOf(shown) !== undefined;

  const picked = usePicked(writing, clips);
  const { topics, asks } = useTopics({
    ...{ step, clips, lanes, update, pen, writing },
    item: marks ? shown : undefined,
    names: several
      ? {
          whole: { name: answers.length === 2 ? "Both looks" : "All looks", says: GENERAL },
          one: { name: `Look ${letter}`, says: "From start to end" },
          moment: "This moment",
        }
      : { whole: { name: "The whole look", says: GENERAL }, moment: "This moment" },
  });

  const rounds = threadOf({ detail, step, draft, writing: writing?.key });
  const said = talkOf({ detail, step, rounds });
  const stage = useStage({
    ...{ detail, step, source, clips, bar, pen, draft, update, said },
    item: shown,
    keys: instead,
    writes: Boolean(marks),
    onOpen: (id) => {
      if (id) setLooked(id);
      setWay("video");
    },
  });
  /** He writes on a second, or did: then the line of time is there with all it has. */
  const timed =
    (writing?.time ?? writing?.range) !== undefined || clips.pins.length > 0 || stage.stands;
  const media = shown?.media;
  const thin = media?.sound === false && (media.seconds ?? 0) <= SHORT && !timed;
  const around = (from: number, to: number) => {
    stage.shut();
    clips.around(from, to);
  };
  /** On a part of the sound of the one that is large; words that are there are now about it. */
  const onStretch = (part: SoundLane, range: readonly [number, number]) => {
    if (!shown) return;
    const place = { at: { step, answer: shown.key }, on: name, part, range };
    if (writing) {
      update((d) =>
        d.writing ? { ...d, writing: { ...place, key: d.writing.key, text: d.writing.text } } : d,
      );
    } else pen.write?.(place);
    requestAnimationFrame(() => document.querySelector<HTMLElement>(".bar-write")?.focus());
  };

  return (
    <>
      <Page
        see={
          <>
            <div
              ref={card}
              className="see-card"
              data-tall={ratio < 1 ? "" : undefined}
              {...arrival}
              style={{ "--ratio": ratio, "--n": 1 } as CSSProperties}
            >
              {items.map((item) => (
                <div key={item.key} className="see-one" data-on={item === shown ? "" : undefined}>
                  {clips.picture(item, undefined, asks?.picture && item === shown)}
                </div>
              ))}
              {given && <span className="look-given">{given}</span>}
            </div>
            {shown && isClip(shown) && (
              <Frames
                key={shown.key}
                {...{ clips, source, pictures }}
                item={shown}
                open={way === "frames" && canFrame}
                {...{ every }}
                picked={picked}
                onPick={marks ? () => pen.write?.(clips.about(shown)) : undefined}
                onShut={() => setWay("video")}
              />
            )}
            {stage.view}
            {shown && isClip(shown) && (
              <div className="see-over">
                <Ways
                  way={way}
                  onWay={(next) => {
                    if (stage.on) stage.door.shut();
                    setWay(next);
                  }}
                  disabled={!canFrame}
                  more={stage.tabs}
                />
                {way === "frames" && canFrame && !stage.on && (
                  <Which {...{ clips, every }} item={shown} onEvery={setEvery} />
                )}
                {bar && pen.adding ? (
                  <Adding
                    group={clips.group}
                    onAdd={() => pen.write?.(clips.about(shown))}
                    onDone={() => {
                      bar.addPlaces(false);
                      document.querySelector<HTMLElement>(".bar-write")?.focus();
                    }}
                  />
                ) : (
                  stage.over
                )}
              </div>
            )}
          </>
        }
      >
        <Head page={props} of={of}>
          {answer && !open && (
            <>
              {several && (
                <p className="see-n">
                  <span>{`Look ${letter} of ${COUNTS[answers.length - 1] ?? answers.length}`}</span>
                  {fresh(answer) && <b data-tone="new">New</b>}
                  {answer.suggested && <b data-tone="suggested">Suggested</b>}
                </p>
              )}
              <h1 ref={heading} tabIndex={-1} className="see-title" dir="auto">
                {name}
              </h1>
              <p className="see-p" dir="auto">
                {answer.line ?? rest}
              </p>
              {answer.weak && (
                <p className="see-quiet" dir="auto">
                  Not sure yet: {answer.weak}
                </p>
              )}
              {sheet.weak && (
                <p className="see-quiet" dir="auto">
                  Not sure yet: {sheet.weak}
                </p>
              )}
              {sheet.alsoMoment && (
                <p className="see-quiet">
                  Your pick settles two things: the look, and the big moment.
                </p>
              )}
              {says && (
                <p className="see-quiet" role="status">
                  <strong dir="auto">{says}.</strong> You see the mix in the next step.
                </p>
              )}
              {answer.colours && (
                <span className="look-colours" role="img" aria-label="Its colours">
                  {answer.colours.slice(0, 6).map((colour) => (
                    <span key={colour} style={{ background: colour }} />
                  ))}
                </span>
              )}
              {(sheet.say || sheet.ask) && (
                <button
                  type="button"
                  className="bare look-more"
                  aria-expanded={told}
                  onClick={() => setTold(!told)}
                >
                  {told ? "Show less" : "What the Director says"}
                </button>
              )}
              {told && (
                <>
                  {sheet.ask && <p className="see-p">{sheet.ask}</p>}
                  <Say key={round} text={sheet.say} />
                </>
              )}
            </>
          )}
          {open && (
            <>
              <h1 ref={heading} tabIndex={-1} className="see-title">
                Your mix
              </h1>
              <Mix
                key={round}
                {...{ items, source, mix }}
                answers={plain}
                pick={pick ?? shown?.key}
                onMix={
                  decision ? undefined : (next) => update((d) => ({ ...d, ...based(d), mix: next }))
                }
              />
              <button type="button" className="bare look-more" onClick={() => setMixing(false)}>
                Close the mix
              </button>
            </>
          )}
        </Head>
      </Page>
      <div className="step-dock">
        {shown && isClip(shown) && (
          <Player
            {...{ clips, lanes, pictures, thin }}
            item={shown}
            name={`Look ${letter}`}
            scenes={NO_SCENES}
            pins={pinsOf({ own: clips.pins, came: [], said })}
            selected={clips.selected}
            onPins={(pins) => {
              bar?.look();
              pointOut(pins.map(({ note }) => note.id));
            }}
            stands={stage.stands}
            chips={stage.chips}
            stretches={stretchesOf(
              said.filter((one) => one.kind !== "mine" || one.comment.on?.at.answer === shown.key),
              round,
              writing?.at.answer === shown.key ? writing : undefined,
            )}
            onPin={(pin) => {
              stage.shut();
              if (pin.tone === "his") return clips.onPin(pin);
              const place = aroundOf({ time: pin.from, range: pin.note.where.range });
              if (place) around(...place);
            }}
            onStretch={marks ? onStretch : undefined}
            onPlayStretch={({ from, to }) => around(from, to)}
            asks={asks?.sound}
            keys={{ frames: Boolean(canFrame && marks) }}
          />
        )}
        <Strip
          label="The looks"
          ratio={ratio}
          chosen={shown?.key}
          onChoose={choose}
          parts={items.map((item: Item, i) => {
            const one = answers[i] as SheetAnswer;
            const title = `${letterOf(i)}, ${parted(one.title)[0]}`;
            const seconds = item.media?.seconds;
            const long = seconds === undefined ? "A picture" : lasts(seconds);
            const taken = goesInto(answers, pick, mix, i);
            const isNew = !taken && fresh(one);
            const sub = taken ?? long;
            return {
              key: item.key,
              label: `${title}. ${isNew ? "New, " : ""}${sub}${pick === item.key ? ". Your pick" : ""}`,
              name: title,
              sub: isNew ? (
                <>
                  <b>New</b>, {sub}
                </>
              ) : (
                sub
              ),
              node: isClip(item) ? (
                <StripClip
                  src={of.url(item.path)}
                  group={clips.group}
                  at={clips.rest(item) ? (item.media?.seconds ?? 0) * REST_AT : 0}
                />
              ) : undefined,
              src: isClip(item) ? undefined : of.url(item.path),
            };
          })}
        />
        <StepBar
          around={around}
          others={stage.others}
          door={stage.door}
          bar={back ? undefined : bar}
          {...{ detail, back, read }}
          online={props.online}
          selected={
            stage.selected ?? {
              name: several && about && !about.at.answer ? "all of it" : name,
              onWider: several && about?.at.answer ? () => widen(update, step) : undefined,
              live: <Now transport={clips.group} rate={clips.rate} />,
              topics,
            }
          }
          actions={[
            ...(mixLabel && onPick
              ? [
                  {
                    id: "mix",
                    icon: "mix" as const,
                    label: mixLabel,
                    pressed: open,
                    onPress: () => {
                      setMixing(!open);
                      if (!open) update((d) => ({ ...d, ...based(d) }));
                    },
                  },
                ]
              : []),
          ]}
          asks={
            several
              ? `Ask, or: take the movement of ${letter === "B" ? "A" : "B"}`
              : "Ask, or say what to change"
          }
          {...(several && shown ? { pick: shown.key, yes: `This look, ${mixed ?? letter}` } : {})}
          see={({ answer, time }) => {
            if (answer !== undefined) choose(answer);
            if (time !== undefined) clips.around(...(aroundOf({ time }) as [number, number]));
          }}
          onOpen={props.onOpen}
        />
      </div>
    </>
  );
}
