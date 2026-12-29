/**
 * The wait for the next thing to judge: what he chose stays before his eyes, as large as it was, with
 * his own words to it, until the new one takes its place.
 */
import { STEP_IDS, type StepId } from "@framevise/spec";
import type { CSSProperties } from "react";
import type { Source } from "../../shared/review/Files.tsx";
import { useLoads } from "../../shared/review/loads.ts";
import { Tag } from "../../shared/ui/index.ts";
import { type StepViewProps, Told, ToTheTeam, useHeading } from "./Around.tsx";
import { BigPlay } from "./BigPlay.tsx";
import { chosenIn } from "./chosen.ts";
import { SkipToAnswer } from "./Intent.tsx";
import { YouWrote } from "./LookedBack.tsx";
import { TALL } from "./Stage.tsx";
import { Track } from "./Track.tsx";
import { held, type Item, ratioOf, useClips } from "./use-clips.tsx";
import type { Pen } from "./use-pen.ts";
import { YourNotes } from "./YourNotes.tsx";

type Waits = "plan" | "looks" | "moment";

/** What the plan says while it is waited for. */
export const PLAN_WAITS = () => SAYS.plan;

const SAYS: Record<Waits, { head: string; line: string; next: string; tag: string }> = {
  plan: {
    head: "Your film stays. Now it gets its plan.",
    line: "The team plans it from the first second to the last. The plan comes here, in this place.",
    next: "You see the whole film as drawings, and say what to change.",
    tag: "The film you chose",
  },
  looks: {
    head: "Your plan stays. Now it gets its look.",
    line: "The team makes the big moment in two or three looks. They come here, in this place.",
    next: "You see them move, and choose one.",
    tag: "The big moment of your plan",
  },
  moment: {
    head: "Your look stays. Now it gets its big moment.",
    line: "The team makes the big moment in the look you chose. It comes here, in this place.",
    next: "You watch it with its sound, and say what to change.",
    tag: "The look you chose",
  },
};

/** The step whose yes set the team to work, and what he chose in it. */
export function stays(detail: StepViewProps["detail"], step: StepId) {
  const from = STEP_IDS[STEP_IDS.indexOf(step) - 1];
  const chosen = from && chosenIn(detail, from);
  return chosen && { ...chosen, step: from };
}

export function Coming(props: StepViewProps & { pen: Pen }) {
  const { detail, client, online, version, pen } = props;
  const step = props.step as Waits;
  const { gates, film, work } = detail;
  const heading = useHeading(undefined);
  const chosen = stays(detail, step);
  const before = STEP_IDS[STEP_IDS.indexOf(step) - 1] as StepId;
  const row = gates.find(({ gate }) => gate.stage === before);
  const { files = [], shown } = row?.submission ?? {};
  const revision = `${version}.${chosen?.round ?? 0}`;
  const [loads, report] = useLoads(revision);
  const source: Source = { client, film, revision, report, loads };
  const pick = row?.gate.status === "decided" ? row.gate.decision?.pick : undefined;
  const item: Item | undefined = chosen && {
    key: pick ?? "chosen",
    ...(pick ? { answer: pick } : {}),
    title: chosen.title ?? SAYS[step].tag,
    ...held({ files, media: shown?.media ?? [] }, chosen.path),
    round: chosen.round,
  };
  const clips = useClips({
    ...{ step: before, round: chosen?.round ?? 1, items: item ? [item] : [], source, pen },
    ...{ notes: [], inView: () => true, chosen: undefined },
  });
  const ratio = ratioOf(item);
  const says = SAYS[step];
  return (
    <main className={item ? "step-page two" : "step-page"}>
      <div className="pane judge">
        <SkipToAnswer />
        <Told stale={props.stale} failed={false} onRetry={props.onRetry} online={online} />
        <h1 ref={heading} tabIndex={-1}>
          {says.head}
        </h1>
        <p className="judge-line">
          {work?.away
            ? "Nobody is listening now. Write “go on” in the chat, and it comes here, in this place."
            : says.line}
        </p>
        <YouWrote detail={detail} step={before} />
        <h2>What comes next</h2>
        <p>{says.next}</p>
        <ToTheTeam notes={detail.notes} step={step} />
        <YourNotes />
      </div>
      {item && (
        <section
          className="watch judged"
          tabIndex={-1}
          aria-label={says.tag}
          style={{ "--ratio": ratio, "--n": 1 } as CSSProperties}
        >
          <ul className="looks moments" data-tall={ratio < TALL ? "" : undefined}>
            <li>
              {clips.picture(item)}
              <Tag tone="owner" icon="done">
                {says.tag}
              </Tag>
              {clips.moving && <BigPlay clips={clips} name={item.title} />}
            </li>
          </ul>
          {clips.moving && <Track clips={clips} source={source} item={item} plays="Play" />}
        </section>
      )}
    </main>
  );
}
