/**
 * The wait for the next thing to judge, and for the film: what he chose or saw last stays large, the
 * words say what happens, and he can still write to the team.
 */
import { type RoomWork, STEP_IDS, STEP_NAMES, type StepId } from "@framevise/spec";
import type { CSSProperties } from "react";
import type { Source } from "../../../shared/review/Files.tsx";
import { useLoads } from "../../../shared/review/loads.ts";
import { type StepViewProps, ToTheTeam, useHeading } from "../Around.tsx";
import { chosenIn } from "../chosen.ts";
import { YouWrote } from "../LookedBack.tsx";
import { spotOf } from "../model.ts";
import { Head } from "../page/Words.tsx";
import { Page } from "../parts/Page.tsx";
import { StepBar } from "../parts/StepBar.tsx";
import { Said } from "../Said.tsx";
import { held, type Item, isClip, itemsOf, ratioOf, useClips } from "../use-clips.tsx";
import type { BarState, Pen } from "../use-pen.ts";
import { Now, Small } from "./Selected.tsx";
import { TimeLine } from "./TimeLine.tsx";
import { filmItem } from "./Watch.tsx";

type Waiting = "plan" | "looks" | "moment";

const SAYS: Record<Waiting, { head: string; line: string; next: string; tag: string }> = {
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

/** What the plan says while it is waited for. */
export const PLAN_WAITS = () => SAYS.plan;

/** The step whose yes set the team to work, and what he chose in it. */
export function stays(detail: StepViewProps["detail"], step: StepId) {
  const from = STEP_IDS[STEP_IDS.indexOf(step) - 1];
  const chosen = from && chosenIn(detail, from);
  return chosen && { ...chosen, step: from };
}

type Props = StepViewProps & { pen: Pen; bar: BarState | undefined };

/** Looks and the big moment, before there is anything to judge. */
export function Coming(props: Props) {
  const { detail, step } = props;
  const says = SAYS[step as Waiting];
  const chosen = stays(detail, step);
  const before = STEP_IDS[STEP_IDS.indexOf(step) - 1] as StepId;
  const row = detail.gates.find(({ gate }) => gate.stage === before);
  const { files = [], shown } = row?.submission ?? {};
  const pick = row?.gate.status === "decided" ? row.gate.decision?.pick : undefined;
  const item: Item | undefined = chosen && {
    key: pick ?? "chosen",
    ...(pick ? { answer: pick } : {}),
    title: chosen.title ?? says.tag,
    ...held({ files, media: shown?.media ?? [] }, chosen.path),
    round: chosen.round,
  };
  const away = detail.work?.away === true;
  return (
    <Seen {...props} item={item} of={before} notes={[]} name={says.tag}>
      {(heading) => (
        <>
          <h1 ref={heading} tabIndex={-1} className="see-title">
            {says.head}
          </h1>
          <p className="see-p">
            {away
              ? "Nobody is listening now. Write “go on” in the chat, and it comes here, in this place."
              : says.line}
          </p>
          <p className="see-quiet">{says.next}</p>
          {chosen && <p className="see-quiet">{says.tag}, beside it.</p>}
          <YouWrote detail={detail} step={before} />
          <ToTheTeam notes={detail.notes} step={step} />
        </>
      )}
    </Seen>
  );
}

/** The film is not yet shown, or was sent back: how much of it is ready. */
export function BeingMade(props: Props) {
  const { gateId, step, detail, onOpen } = props;
  const { work, gates } = detail;
  const row = gates.find(({ gate }) => gate.gate_id === gateId);
  const decision = row?.gate.status === "decided" ? row.gate.decision : undefined;
  /** The round he sent back; the next one takes its place. */
  const before = row?.submission ?? row?.earlier?.at(-1);
  const last = before?.shown;
  const seen = last
    ? filmItem(last.sheet.file, { files: before?.files ?? [], media: last.media }, last.round)
    : momentOf(gates);
  const notes = detail.notes.filter(
    ({ where, to }) => to !== "team" && where.at?.step === step && where.at.round === last?.round,
  );
  const idle = work?.away === true;
  return (
    <Seen
      {...props}
      item={seen}
      of={last ? step : "moment"}
      notes={last ? notes : []}
      name={last ? "the film" : "the big moment"}
    >
      {(heading) => (
        <>
          <h1 ref={heading} tabIndex={-1} className="see-title">
            {idle ? "Nobody works on your film now" : "Your film is being made"}
          </h1>
          <Progress of={work?.making} idle={idle} />
          <p className="see-quiet">
            {seen &&
              (last
                ? `Beside it: ${seen.title.toLowerCase()}. `
                : "Beside it: the big moment you chose. ")}
            <button type="button" className="bare part-more part-told" onClick={() => onOpen(null)}>
              Go to another film
            </button>
          </p>
          {decision && last && (
            <Said
              decision={decision}
              picked={undefined}
              notes={notes}
              place={({ where }) => spotOf(where, last.sheet, [])}
            />
          )}
          <ToTheTeam notes={detail.notes} step={step} />
        </>
      )}
    </Seen>
  );
}

function Seen(
  props: Props & {
    item: Item | undefined;
    of: StepId;
    notes: Parameters<typeof useClips>[0]["notes"];
    name: string;
    children(heading: ReturnType<typeof useHeading>): React.ReactNode;
  },
) {
  const { item, detail, client, version, pen, bar, online, step } = props;
  const revision = `${version}.${item?.round ?? 0}`;
  const [loads, report] = useLoads(revision);
  const source: Source = { client, film: detail.film, revision, report, loads };
  const clips = useClips({
    ...{ step: props.of, round: item?.round ?? 1, items: item ? [item] : [], source, pen },
    ...{ notes: props.notes, inView: () => true, chosen: undefined },
  });
  const heading = useHeading(undefined);
  const ratio = ratioOf(item);
  const url = item && client.mediaUrl(detail.film, item.path, revision);
  const moves = item !== undefined && isClip(item);
  return (
    <>
      <Page
        picture={
          url
            ? {
                src: url,
                alt: "",
                card: 0,
                ...(moves ? { video: (item?.media?.seconds ?? 0) * 0.8 } : {}),
              }
            : undefined
        }
        see={
          item ? (
            <div className="see-card" style={{ "--ratio": ratio, "--n": 1 } as CSSProperties}>
              <div className="see-one" data-on="">
                {clips.picture(item)}
              </div>
            </div>
          ) : (
            <p className="page-wait">It comes here</p>
          )
        }
      >
        <Head page={{ ...props, back: undefined }}>{props.children(heading)}</Head>
      </Page>
      <div className="step-dock">
        {moves ? (
          <TimeLine clips={clips} name={props.name} />
        ) : (
          <div
            className="parts-strip"
            aria-hidden="true"
            style={{ "--ratio": ratio } as CSSProperties}
          >
            {[1, 2, 3].map((n) => (
              <span key={n} className="strip-part">
                <span className="strip-blank" />
              </span>
            ))}
          </div>
        )}
        <StepBar
          bar={bar}
          {...{ detail, online }}
          selected={{
            name: STEP_NAMES[step],
            ...(moves
              ? { picture: <Small clips={clips} path={item?.path} />, live: <Now clips={clips} /> }
              : { icon: "picture" as const }),
          }}
          actions={[]}
          asks="Write to the team about it"
          onOpen={props.onOpen}
        />
      </div>
    </>
  );
}

/** The version of the big moment he said yes to. */
function momentOf(gates: StepViewProps["detail"]["gates"]) {
  // One yes may have settled both, so the moment may be what the look showed.
  const moment = gates.find(({ gate }) => gate.stage === "moment");
  const { shown, files = [] } = moment?.submission ?? {};
  const decision = moment?.gate.status === "decided" ? moment.gate.decision : undefined;
  const { answers = [] } = shown?.sheet ?? {};
  const picked = answers.find(({ id }) => id === decision?.pick);
  if (!shown || !picked) return undefined;
  return itemsOf([picked], { files, media: shown.media }, shown.round)[0];
}

/** How long it takes from now on, in the words of a person who waits. */
export function leftIn(seconds: number): string {
  const minutes = Math.round(seconds / 60);
  if (minutes < 2) return "About a minute left";
  if (minutes < 90) return `About ${minutes} minutes left`;
  return `About ${Math.round(minutes / 60)} hours left`;
}

export function Progress({ of, idle }: { of: RoomWork["making"]; idle: boolean }) {
  if (!of) {
    return (
      <p className="see-p" role="status">
        {idle
          ? "Go on in the chat. The next round opens here."
          : "The team joins the pieces. The film opens here by itself."}
      </p>
    );
  }
  const all = Math.round(of.of);
  const ready = of.seconds >= of.of ? all : Math.floor(of.seconds);
  return (
    <>
      <p className="see-p seconds-ready">
        <strong>
          {ready} of {all}
        </strong>{" "}
        seconds ready
      </p>
      <progress value={ready} max={all} aria-label="Seconds ready" />
      {/* All pictures are there: what is left is to pack them. */}
      {ready === all ? (
        <p className="see-quiet">Now they become one file.</p>
      ) : (
        of.left !== undefined && <p className="see-quiet">{leftIn(of.left)}</p>
      )}
    </>
  );
}
