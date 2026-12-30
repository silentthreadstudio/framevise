/**
 * Look: the same seconds in two or three looks, playing together. One is large, the others play
 * small in the strip. He chooses one, and may take its movement, letters or colours from another.
 * To write a note picks nothing.
 */
import type { LookPart, SheetAnswer } from "@framevise/spec";
import { type CSSProperties, useRef, useState } from "react";
import { useStanding } from "../../../shared/player/use-transport.ts";
import { useNumberKeys } from "../../../shared/review/number-keys.ts";
import { Icon } from "../../../shared/ui/index.ts";
import { useHeading } from "../Around.tsx";
import { Frames, type Way, Ways } from "../layers/Frames.tsx";
import { goesInto, letterOf, mixSays, mixWords } from "../mix.ts";
import { question } from "../model.ts";
import { toggleArea, widen } from "../page/area.ts";
import { StripClip } from "../page/StripClip.tsx";
import { type PageProps, parted, useShown } from "../page/shown.ts";
import { Head } from "../page/Words.tsx";
import { Page } from "../parts/Page.tsx";
import { type Doing, StepBar } from "../parts/StepBar.tsx";
import { Strip } from "../parts/Strip.tsx";
import { Say } from "../Say.tsx";
import { useArrival } from "../use-arrival.ts";
import { type Item, isClip, itemsOf, REST_AT, ratioOf, useClips } from "../use-clips.tsx";
import { useLanes } from "../watch/use-lanes.ts";
import { usePlayingStrip } from "../watch/use-playing.ts";
import { Still, secondsOf } from "./frames.tsx";
import { Mix } from "./Mix.tsx";

const COUNTS = ["one", "two", "three"];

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
  const clips = useClips({
    ...{ step, round, items, source, pen, notes },
    inView: ({ key }) => key === shown?.key,
    first: shown?.key,
    chosen: shown?.key,
    onNudge: (region) =>
      update((d) => (d.writing ? { ...d, writing: { ...d.writing, region } } : d)),
  });
  const playing = useStanding(clips.group, (p) => p.playing);
  usePlayingStrip(playing);
  const several = answers.length > 1;
  const choose = (id: string) => {
    setLooked(id);
    onPick?.(id);
    clips.hear(id);
  };
  const stage = useRef<HTMLDivElement>(null);
  useNumberKeys(
    stage,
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
  const frames = shown && isClip(shown) ? shown.media?.seconds : undefined;
  const marks = pen.write && !decision && !back && shown;
  const [way, setWay] = useState<Way>("video");
  const { pictures } = useLanes(source, shown);
  const canFrame = shown !== undefined && clips.clipOf(shown) !== undefined;

  return (
    <>
      <Page
        see={
          <>
            <div
              ref={stage}
              className="see-card"
              {...arrival}
              style={{ "--ratio": ratio, "--n": 1 } as CSSProperties}
            >
              {items.map((item) => (
                <div key={item.key} className="see-one" data-on={item === shown ? "" : undefined}>
                  {clips.picture(item)}
                </div>
              ))}
              {shown && isClip(shown) && (
                <button
                  type="button"
                  className="bare look-play"
                  data-playing={playing ? "" : undefined}
                  aria-label={
                    playing
                      ? "Stop"
                      : several
                        ? answers.length === 2
                          ? "Play both videos"
                          : "Play all videos"
                        : "Play the video"
                  }
                  title={playing ? "Stop (Space)" : "Play (Space)"}
                  disabled={!clips.ready}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => clips.group.toggle()}
                >
                  <Icon name={playing ? "pause" : "play"} />
                </button>
              )}
              {marks && (
                <button
                  type="button"
                  className="bare area-key"
                  aria-pressed={Boolean(writing?.region)}
                  onClick={() => toggleArea({ clips, item: shown, draft, update, pen })}
                >
                  Mark an area
                </button>
              )}
              {given && <span className="look-given">{given}</span>}
            </div>
            {shown && isClip(shown) && (
              <Frames
                key={shown.key}
                {...{ clips, source, pictures }}
                item={shown}
                open={way === "frames" && canFrame}
                picked={writing?.time === undefined ? [] : [writing.time]}
                onPick={marks ? () => pen.write?.(clips.about(shown)) : undefined}
                onShut={() => setWay("video")}
              />
            )}
            {shown && isClip(shown) && (
              <div className="see-over">
                <Ways way={way} onWay={setWay} disabled={!canFrame} />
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
                  {`Look ${letter} of ${COUNTS[answers.length - 1] ?? answers.length}`}
                  {fresh(answer) && <b>New</b>}
                  {answer.suggested && <b>Suggested</b>}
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
              {shown && frames !== undefined && (
                <ul className="look-frames" aria-label={`Pictures of ${answer.title}`}>
                  {secondsOf(frames).map(({ second, said }) => (
                    <li key={second}>
                      <button
                        type="button"
                        className="bare"
                        aria-label={`${answer.title} at ${said}`}
                        disabled={!clips.ready}
                        onClick={() => {
                          clips.group.pause();
                          clips.group.go(Math.floor(second * clips.group.rate()));
                          clips.hear(shown.key);
                        }}
                      >
                        <Still item={shown} source={source} second={second} />
                        <span aria-hidden="true">{said}</span>
                      </button>
                    </li>
                  ))}
                </ul>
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
        <Strip
          label="The looks"
          ratio={ratio}
          chosen={shown?.key}
          onChoose={choose}
          parts={items.map((item: Item, i) => {
            const one = answers[i] as SheetAnswer;
            const title = `${letterOf(i)}, ${parted(one.title)[0]}`;
            const seconds = item.media?.seconds;
            const long = seconds === undefined ? "A picture" : `${Math.round(seconds)} seconds`;
            const taken = goesInto(answers, pick, mix, i);
            const sub = taken ?? [fresh(one) ? "New" : "", long].filter(Boolean).join(", ");
            return {
              key: item.key,
              label: `${title}. ${sub}${pick === item.key ? ". Your pick" : ""}`,
              name: title,
              sub,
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
          bar={back ? undefined : bar}
          {...{ detail, back, read }}
          online={props.online}
          selected={{
            name: several && about && !about.at.answer ? "all of it" : name,
            onWider: several && about?.at.answer ? () => widen(update, step) : undefined,
          }}
          actions={
            mixLabel && onPick
              ? [
                  {
                    id: "mix",
                    icon: "mix",
                    label: mixLabel,
                    pressed: open,
                    onPress: () => {
                      setMixing(!open);
                      if (!open) update((d) => ({ ...d, ...based(d) }));
                    },
                  },
                ]
              : []
          }
          asks={
            several
              ? `Write a comment, or: take the movement of ${letter === "B" ? "A" : "B"}`
              : "Ask, or say what to change"
          }
          {...(several && shown ? { pick: shown.key, yes: `This look, ${mixed ?? letter}` } : {})}
          see={({ answer }) => {
            if (answer !== undefined) choose(answer);
          }}
          onOpen={props.onOpen}
        />
      </div>
    </>
  );
}
