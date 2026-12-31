/**
 * Intent: the film in a few words, the Director's one question, and what it is made with, a row
 * for each thing; its sketches, or its ideas, play their part in the strip. Words come first: until
 * there is a sketch its place says who draws it.
 */
import {
  type Decision,
  rowKind,
  SHAPE_NAMES,
  type Sheet,
  type SheetRow,
  shapeOf,
} from "@framevise/spec";
import { type CSSProperties, type RefObject, useLayoutEffect, useRef, useState } from "react";
import type { Draft } from "../../../shared/review/draft.ts";
import { named } from "../../../shared/review/model.ts";
import { useNumberKeys } from "../../../shared/review/number-keys.ts";
import { reload } from "../../../shared/ui/loads.ts";
import { Picture } from "../../../shared/ui/Picture.tsx";
import { clock, fileTitle } from "../../../shared/words.ts";
import { type StepViewProps, useHeading } from "../Around.tsx";
import { fileOf } from "../files.ts";
import { areWays, question } from "../model.ts";
import { widen } from "../page/area.ts";
import { Decided } from "../page/Decided.tsx";
import { type PageProps, parted, ratioOfFormat, useShown } from "../page/shown.ts";
import { Head } from "../page/Words.tsx";
import { Page } from "../parts/Page.tsx";
import { StepBar } from "../parts/StepBar.tsx";
import { type Part, Strip } from "../parts/Strip.tsx";
import { changeKey, Rows } from "../Rows.tsx";
import { Say } from "../Say.tsx";
import { CrewStage } from "../team/Crew.tsx";
import type { BarState, Pen } from "../use-pen.ts";
import { LATER } from "../who.ts";
import { Ask } from "./Ask.tsx";
import { Idea } from "./Idea.tsx";

/** Longer than this, his idea is read and no longer a headline. */
const HEADLINE = 90;

export function Intent(props: PageProps) {
  const { step, detail, pen, row, draft, bar, back } = props;
  const of = useShown(props);
  const { sheet, round, decision, files, answers, there, url } = of;
  const update = decision ? undefined : props.update;
  const { rows = [], pictures = [] } = sheet;
  const ways = areWays(sheet);
  const pick = of.pick;
  const picked = answers.find(({ id }) => id === pick);
  const [looked, setLooked] = useState<string>();
  const page = useRef<HTMLDivElement>(null);
  /** What is large: a way, or one of the sketches of the film. */
  const items = ways
    ? answers.map(({ id, title, file, suggested }) => ({
        ...{ key: id, title: parted(title)[0], file },
        sub:
          decision?.pick === id || draft.pick === id ? "Your pick" : suggested ? "Suggested" : "",
      }))
    : pictures.map(({ title, file }, i) => ({ key: `sketch-${i}`, title, sub: "", file }));
  const large: (typeof items)[number] | undefined =
    items.find(({ key }) => key === (looked ?? pick)) ??
    (ways ? items.find(({ sub }) => sub === "Suggested") : undefined) ??
    items[0];
  // Asked before there is a sketch: the turn is his, and those who draw it work all the same.
  const { who, ...rest } = detail;
  const team = who?.state === "yours" ? rest : detail;
  const helped = detail.work?.helpers.some(({ state }) => state === "working");
  const draws = !decision && !back && (helped || who?.state === "working");
  /** Which of the film's sketches is large, from 1: a note is on it, and the bar names it. */
  const sketch = !ways && pictures.length > 0 && large ? items.indexOf(large) + 1 : 0;
  // He just starts to write: on the way he picked, or on the sketch that is chosen.
  pen.chosen.current = () =>
    ways && picked
      ? { at: { step, answer: picked.id }, on: picked.title }
      : sketch && large
        ? { at: { step, picture: sketch }, on: large.title }
        : undefined;
  const choose = (key: string) => {
    setLooked(key);
    if (ways) update?.((d) => ({ ...d, pick: key }));
  };
  useNumberKeys(page, ways ? answers.map(({ id }) => id) : [], ways && update ? choose : undefined);

  const last = of.asked ? row.earlier?.at(-1)?.shown?.sheet.rows : undefined;
  const before = (one: SheetRow) => {
    const own = decision?.changes?.find(({ name }) => name === one.name);
    if (own) return own;
    const was = last?.find(({ name }) => name === one.name)?.value;
    return was && was !== one.value ? { from: was, to: one.value } : undefined;
  };
  const shape = rows.findIndex((one) => rowKind(one) === "shape");
  const cut = cutTo(sheet, shape, draft, decision);
  const drawn = ratioOfFormat(sheet.format);
  const ratio = cut ? ratioOfFormat(cut) : drawn;

  const file = large?.file && there(large.file) ? large.file : undefined;
  const moving = file !== undefined && fileOf(files, file).kind === "video";
  const picture = file
    ? { src: url(file), alt: `Sketch: ${large?.title}`, ...(moving ? { video: 0 } : {}) }
    : undefined;
  const heading = useHeading(round);
  const asks = answers.length > 0 && !ways;
  const tight = useFit(page, heading, asks, `${round} ${props.draft.pick ?? ""}`);
  const title = ways ? question(step, sheet) : (sheet.title ?? question(step, { say: "" }));
  const line = ways ? answers.find(({ id }) => id === large?.key)?.line : undefined;

  const asked = asks && (
    <Ask {...{ step, sheet, answers, draft, update, pen }} picked={decision?.pick} still={false} />
  );

  // What his words are about.
  const writing =
    draft.writing && (draft.writing.text.trim() || bar?.open) ? draft.writing : undefined;
  const about = writing
    ? writing.at.ask
      ? "The question"
      : writing.at.picture
        ? (pictures[writing.at.picture - 1]?.title ?? "The film")
        : writing.at.row
          ? (rows[writing.at.row - 1]?.name ?? "The film")
          : writing.at.answer
            ? parted(answers.find(({ id }) => id === writing.at.answer)?.title ?? "The film")[0]
            : writing.time === undefined
              ? "The film"
              : clock(writing.time)
    : undefined;

  return (
    <>
      <Page
        picture={picture}
        see={
          file && (moving || cut) ? (
            <div className="see-card" style={{ "--ratio": ratio, "--n": 1 } as CSSProperties}>
              <div className="see-one" data-on="">
                {moving ? (
                  <video
                    className="sketch"
                    src={url(file)}
                    crossOrigin="anonymous"
                    autoPlay
                    loop
                    muted
                    playsInline
                    aria-label={`Sketch: ${large?.title}`}
                    onError={reload}
                  />
                ) : (
                  <Picture className="sketch" src={url(file)} alt={`Sketch: ${large?.title}`} />
                )}
              </div>
              {cut && (
                <p className="cut-why">
                  <strong>Only cut for now.</strong> The Director draws it{" "}
                  {SHAPE_NAMES[cut].toLowerCase()} next.
                </p>
              )}
            </div>
          ) : undefined
        }
        instead={
          pictures.length > 0 || ways ? (
            <p className="page-wait">The sketch comes here</p>
          ) : draws ? (
            <CrewStage detail={team} />
          ) : (
            <p className="page-wait" data-none="">
              No sketch yet
            </p>
          )
        }
      >
        <Head page={props} of={of}>
          <div
            ref={page}
            className="intent-words"
            data-asks={asks ? "" : undefined}
            data-tight={tight}
          >
            {ways && !of.asked && !decision && detail.work?.idea && (
              <Idea name="Your idea:" text={detail.work.idea} />
            )}
            <h1
              ref={heading}
              tabIndex={-1}
              className="see-title"
              data-long={title.length > HEADLINE ? "" : undefined}
              dir="auto"
            >
              {title}
            </h1>
            {line && (
              <p className="see-p" role="status" dir="auto">
                {line}
              </p>
            )}
            {sheet.say && <Say key={round} text={sheet.say} />}
            {/* The question comes before the settings: it is never out of sight. */}
            {asked}
            <Rows
              {...{ step, sheet, before, pen, update }}
              heard={(path) => (there(path) ? url(path) : undefined)}
            />
            {sheet.weak && (
              <p className="see-quiet panel-says" dir="auto">
                <strong>Not sure yet:</strong> {sheet.weak}
              </p>
            )}
          </div>
        </Head>
        {back && <Decided {...{ sheet, before }} />}
      </Page>
      <div className="step-dock">
        {items.length > 0 && (
          <Strip
            label={ways ? "The ideas" : "The sketches"}
            ratio={drawn}
            // Among ideas the ring is his choice; what only is shown large has none.
            chosen={ways ? pick : large?.key}
            onChoose={choose}
            parts={items.map((item) => part(item, files, there, url))}
          />
        )}
        <StepBar
          bar={back ? undefined : bar}
          {...{ detail, back }}
          online={props.online}
          selected={{
            name:
              about ?? `“${ways && picked ? parted(picked.title)[0] : (large?.title ?? title)}”`,
            ...(file && !moving ? { src: url(file) } : { icon: "picture" as const }),
            onWider:
              writing &&
              (writing.at.answer || writing.at.row || writing.at.ask || writing.at.picture)
                ? () => widen(props.update, step)
                : undefined,
          }}
          actions={[]}
          see={({ answer, picture: at }) => {
            const key = answer ?? (at === undefined ? undefined : items[at - 1]?.key);
            if (key !== undefined) choose(key);
          }}
          asks={`Write what you would change, or another ${ways ? "idea" : "ending"}`}
          onOpen={props.onOpen}
        />
      </div>
    </>
  );
}

function part(
  item: { key: string; title: string; sub: string; file: string | undefined },
  files: ReturnType<typeof useShown>["files"],
  there: (path: string) => boolean,
  url: (path: string) => string,
): Part {
  const { key, title, sub, file } = item;
  const src = file && there(file) ? url(file) : undefined;
  const moving = src !== undefined && file !== undefined && fileOf(files, file).kind === "video";
  return {
    key,
    name: title,
    sub,
    label: [title, sub, src ? "" : "No sketch yet"].filter(Boolean).join(". "),
    src: moving ? undefined : src,
    node: moving ? (
      <video
        src={`${src}#t=0.1`}
        crossOrigin="anonymous"
        muted
        preload="metadata"
        onError={reload}
      />
    ) : undefined,
  };
}

/** The most the words of a page give up so that the question and its answers stay in view. */
const TIGHTEST = 4;

/**
 * How much the words must give up: none where all of them fit, and one more until they do. A title of
 * three lines or more is made smaller by itself.
 */
function useFit(
  words: RefObject<HTMLDivElement | null>,
  title: RefObject<HTMLHeadingElement | null>,
  asks: boolean,
  key: string,
) {
  const [tight, setTight] = useState(0);
  const [size, setSize] = useState("");
  useLayoutEffect(() => {
    const box = words.current?.closest<HTMLElement>(".page-words");
    if (!box) return;
    const watch = new ResizeObserver(() => setSize(`${box.clientWidth} ${box.clientHeight}`));
    watch.observe(box);
    return () => watch.disconnect();
  }, [words]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new size or round is fitted anew
  useLayoutEffect(() => setTight(0), [size, key]);
  useLayoutEffect(() => {
    const at = words.current;
    const box = at?.closest<HTMLElement>(".page-words");
    const head = title.current;
    if (!asks || !at || !box) return;
    if (head && !head.dataset.three) {
      const line = Number.parseFloat(getComputedStyle(head).lineHeight);
      if (head.offsetHeight > line * 2.5) head.dataset.three = "true";
    }
    // All of it, opened by him, may run on.
    if (at.querySelector(".say-words:not([data-short])")) return;
    const ask = at.querySelector(".ask");
    if (!ask) return;
    // The settings under it are there to be scrolled to.
    const foot = ask.getBoundingClientRect().bottom - box.getBoundingClientRect().top;
    if (foot + box.scrollTop > box.clientHeight - 1 && tight < TIGHTEST) setTight(tight + 1);
  });
  return tight;
}

/** The shape he took instead of the one that the pictures were drawn for. */
function cutTo(sheet: Sheet, at: number, draft: Draft, decision: Decision | undefined) {
  const row = sheet.rows?.[at];
  if (!row) return undefined;
  const to = decision
    ? decision.changes?.find(({ name }) => name === row.name)?.to
    : draft.marks?.find(({ key }) => key === changeKey(at + 1))?.text;
  return to === undefined ? undefined : shapeOf(sheet, row, to);
}

/** While the Director works: his idea, what happens now, and each sketch as soon as it is saved. */
export function Making(props: StepViewProps & { pen: Pen; bar: BarState | undefined }) {
  const { detail, client, online, version, bar, title } = props;
  const { work, film } = detail;
  const heading = useHeading(undefined);
  const idea = work?.idea;
  const [looked, setLooked] = useState<string>();
  // The newest are listed first; here each keeps the place it came to.
  const sketches = (work?.files ?? [])
    .filter(({ kind }) => kind === "image")
    .slice(0, 8)
    .reverse()
    .map((file) => ({
      key: file.path,
      title: fileTitle(named(file.path)),
      src: client.mediaUrl(film, file.path, `${version}.${file.at}`),
    }));
  const large = sketches.find(({ key }) => key === looked) ?? sketches.at(-1);
  // A few words are the title themselves; more of them stand under the name of the film.
  const long = idea !== undefined && idea.length > HEADLINE;
  const words = long ? title : (idea ?? "Your film begins");
  return (
    <>
      <Page
        picture={large && { src: large.src, alt: `Sketch: ${large.title}` }}
        instead={<CrewStage detail={detail} />}
      >
        <Head page={{ ...props, back: undefined }}>
          {idea && !long && <p className="see-n">Your idea</p>}
          <h1
            ref={heading}
            tabIndex={-1}
            className="see-title"
            data-long={words.length > HEADLINE ? "" : undefined}
            dir="auto"
          >
            {words}
          </h1>
          {long && <Idea name="Your idea:" text={idea} />}
          <p className="see-p" role="status" data-away={work?.away ? "" : undefined}>
            {work?.away
              ? LATER
              : `The Director is ${sketches.length > 0 ? "drawing" : "reading"} it.${detail.clock?.limit === undefined ? " One to three minutes." : ""}`}
          </p>
        </Head>
      </Page>
      <div className="step-dock">
        {sketches.length > 0 && (
          <Strip
            label="The sketches"
            ratio={ratioOfFormat()}
            chosen={large?.key}
            onChoose={setLooked}
            parts={sketches.map(({ key, title, src }) => ({ key, label: title, name: title, src }))}
          />
        )}
        <StepBar
          bar={bar}
          {...{ detail, online }}
          selected={{
            name: "all of it",
            ...(large ? { src: large.src } : { icon: "picture" as const }),
          }}
          actions={[]}
          asks="Ask, or say what to change"
          onOpen={props.onOpen}
        />
      </div>
    </>
  );
}
