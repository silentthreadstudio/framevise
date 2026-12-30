/**
 * The wait for the next thing to judge, and for the film: while there is nothing of it to see, those
 * who make it have its place; a film he saw before stays there. He can still write to the team.
 */
import { type RoomWork, type SheetScene, STEP_IDS, type StepId } from "@framevise/spec";
import { type CSSProperties, useMemo, useState } from "react";
import type { Source } from "../../../shared/review/Files.tsx";
import { useLoads } from "../../../shared/review/loads.ts";
import { Telling } from "../../../shared/ui/Telling.tsx";
import { type StepViewProps, useHeading } from "../Around.tsx";
import { chosenIn } from "../chosen.ts";
import { YouWrote } from "../LookedBack.tsx";
import { Head } from "../page/Words.tsx";
import { Page } from "../parts/Page.tsx";
import { pointOut } from "../parts/point-out.ts";
import { StepBar } from "../parts/StepBar.tsx";
import { Said } from "../Said.tsx";
import { isGrowing, STILL_MADE, TeamStage } from "../team/Stage.tsx";
import { type Item, isClip, ratioOf, useClips } from "../use-clips.tsx";
import type { BarState, Pen } from "../use-pen.ts";
import { GO_ON, LATER } from "../who.ts";
import { Player, scenesFrom } from "./Player.tsx";
import { useLanes } from "./use-lanes.ts";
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
  const away = detail.work?.away === true;
  return (
    <Seen {...props} item={undefined} of={before} notes={[]} name={says.tag}>
      {(heading) => (
        <>
          <h1 ref={heading} tabIndex={-1} className="see-title">
            {says.head}
          </h1>
          <p className="see-p">{away ? LATER : says.line}</p>
          <p className="see-quiet">{!away && isGrowing(detail.work) ? STILL_MADE : says.next}</p>
          {chosen && <Kept {...props} chosen={chosen} name={says.tag} />}
          <YouWrote detail={detail} step={before} />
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
    : undefined;
  const chosen = last ? undefined : stays(detail, step);
  const notes = detail.notes.filter(
    ({ where, to }) => to !== "team" && where.at?.step === step && where.at.round === last?.round,
  );
  const idle = work?.away === true;
  return (
    <Seen
      {...props}
      item={seen}
      of={step}
      notes={last ? notes : []}
      scenes={before?.scenes}
      name="the film"
    >
      {(heading) => (
        <>
          <h1 ref={heading} tabIndex={-1} className="see-title">
            {idle ? "Nobody works on your film now" : "Your film is being made"}
          </h1>
          <Progress of={work?.making} idle={idle} />
          {!seen && !idle && isGrowing(work) && <p className="see-quiet">{STILL_MADE}</p>}
          <p className="see-quiet">
            {seen && `Beside it: ${seen.title.toLowerCase()}. `}
            <button type="button" className="bare part-more part-told" onClick={() => onOpen(null)}>
              Go to another film
            </button>
          </p>
          {chosen && <Kept {...props} chosen={chosen} name="The big moment you chose" />}
          {decision && last && <Said decision={decision} picked={undefined} />}
        </>
      )}
    </Seen>
  );
}

/** What he chose before this, small beside the words: the place of the page is for what comes. */
export function Kept(props: {
  chosen: NonNullable<ReturnType<typeof stays>>;
  name: string;
  detail: StepViewProps["detail"];
  client: StepViewProps["client"];
  version: string;
}) {
  const { chosen, name, detail, client, version } = props;
  const { path, media, title } = chosen;
  const [none, setNone] = useState(false);
  if (none) return null;
  const src = client.mediaUrl(detail.film, path, `${version}.${chosen.round}`);
  const ratio = (media.w ?? 16) / (media.h ?? 9);
  return (
    <figure className="see-kept" style={{ "--ratio": ratio } as CSSProperties}>
      <span>
        <Telling
          src={src}
          clip={media.seconds === undefined ? undefined : { seconds: media.seconds }}
          onNothing={() => setNone(true)}
        />
      </span>
      <figcaption>
        <span>{name}</span>
        {title && <b dir="auto">{title}</b>}
      </figcaption>
    </figure>
  );
}

function Seen(
  props: Props & {
    item: Item | undefined;
    of: StepId;
    notes: Parameters<typeof useClips>[0]["notes"];
    scenes?: readonly SheetScene[] | undefined;
    name: string;
    children(heading: ReturnType<typeof useHeading>): React.ReactNode;
  },
) {
  const { item, detail, client, version, pen, bar, online } = props;
  const revision = `${version}.${item?.round ?? 0}`;
  const [loads, report] = useLoads(revision);
  const source: Source = { client, film: detail.film, revision, report, loads };
  const scenes = useMemo(() => scenesFrom(props.scenes), [props.scenes]);
  const clips = useClips({
    ...{ step: props.of, round: item?.round ?? 1, items: item ? [item] : [], source, pen },
    ...{ notes: props.notes, inView: () => true, chosen: undefined, scenes },
  });
  const heading = useHeading(undefined);
  const ratio = ratioOf(item);
  const moves = item !== undefined && isClip(item);
  const { lanes, pictures } = useLanes(source, item);
  return (
    <>
      <Page
        see={
          item ? (
            <div className="see-card" style={{ "--ratio": ratio, "--n": 1 } as CSSProperties}>
              <div className="see-one" data-on="">
                {clips.picture(item)}
              </div>
            </div>
          ) : (
            <TeamStage detail={detail} />
          )
        }
      >
        <Head page={{ ...props, back: undefined }}>{props.children(heading)}</Head>
      </Page>
      <div className="step-dock">
        {moves ? (
          <Player
            {...{ clips, item, scenes, lanes, pictures }}
            name={props.name}
            pins={clips.pins}
            selected={clips.selected}
            onPin={clips.onPin}
            onPins={(pins) => {
              bar?.look();
              pointOut(pins.map(({ note }) => note.id));
            }}
          />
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
          selected={{ name: "all of it" }}
          actions={[]}
          asks="Ask, or say what to change"
          onOpen={props.onOpen}
        />
      </div>
    </>
  );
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
          ? `${GO_ON}. The next round opens here.`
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
