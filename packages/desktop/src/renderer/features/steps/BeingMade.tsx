/**
 * The wait for the film: how many of its seconds are drawn, as the engine counts them, and how long
 * it still takes once that is known. Beside it plays what he saw last: the round before, or the big
 * moment he said yes to.
 */
import type { RoomWork } from "@framevise/spec";
import type { CSSProperties } from "react";
import type { Source } from "../../shared/review/Files.tsx";
import { useLoads } from "../../shared/review/loads.ts";
import { Button, Icon, Tag } from "../../shared/ui/index.ts";
import { type StepViewProps, Told, ToTheTeam, useHeading } from "./Around.tsx";
import { BigPlay } from "./BigPlay.tsx";
import { filmItem } from "./Film.tsx";
import { SkipToAnswer } from "./Intent.tsx";
import { spotOf } from "./model.ts";
import { Said } from "./Said.tsx";
import { TALL } from "./Stage.tsx";
import { Track } from "./Track.tsx";
import { itemsOf, ratioOf, useClips } from "./use-clips.tsx";
import type { Pen } from "./use-pen.ts";
import { YourNotes } from "./YourNotes.tsx";

export function BeingMade(props: StepViewProps & { pen: Pen }) {
  const { gateId, step, detail, client, online, version, pen, onOpen } = props;
  const { work, gates, film } = detail;
  const heading = useHeading(undefined);
  const row = gates.find(({ gate }) => gate.gate_id === gateId);
  const decision = row?.gate.status === "decided" ? row.gate.decision : undefined;
  /** The round he sent back; the next one takes its place. */
  const before = row?.submission ?? row?.earlier?.at(-1);
  const last = before?.shown;
  const seen = last
    ? filmItem(last.sheet.file, { files: before?.files, media: last.media }, last.round)
    : momentOf(gates);
  const revision = `${version}.${last?.round ?? 0}`;
  const [loads, report] = useLoads(revision);
  const source: Source = { client, film, revision, report, loads };
  const of = last ? step : "moment";
  const mine = detail.notes.filter(
    ({ where, to }) => to !== "team" && where.at?.step === step && where.at.round === last?.round,
  );
  const clips = useClips({
    ...{ step: of, round: seen?.round ?? 1, items: seen ? [seen] : [], source, pen },
    ...{ notes: last ? mine : [], inView: () => true, chosen: undefined },
  });
  const shape = ratioOf(seen);
  const idle = work?.away === true;
  return (
    <main className={seen ? "step-page two" : "step-page"}>
      <div className="pane judge">
        <SkipToAnswer />
        <Told stale={props.stale} failed={false} onRetry={props.onRetry} online={online} />
        <h1 ref={heading} tabIndex={-1}>
          {idle ? "Nobody works on your film now" : "Your film is being made"}
        </h1>
        <Progress of={work?.making} idle={idle} />
        {!idle && <h2>Until then</h2>}
        <Button className="judge-go" onClick={() => onOpen(null)}>
          <Icon name="films" />
          Go to another film
        </Button>
        {decision && last && (
          <Said
            decision={decision}
            picked={undefined}
            notes={mine}
            place={({ where }) => spotOf(where, last.sheet, [])}
          />
        )}
        <ToTheTeam notes={detail.notes} step={step} />
        <YourNotes />
      </div>
      {seen && (
        <section
          className="watch judged"
          tabIndex={-1}
          aria-label={seen.title}
          style={{ "--ratio": shape, "--n": 1 } as CSSProperties}
        >
          <ul className="looks moments" data-tall={shape < TALL ? "" : undefined}>
            <li>
              {clips.picture(seen)}
              {last ? (
                <Tag>{seen.title}</Tag>
              ) : (
                <Tag tone="owner" icon="done">
                  The big moment you chose
                </Tag>
              )}
              <BigPlay clips={clips} name={last ? "the film" : "the big moment"} />
            </li>
          </ul>
          <Track clips={clips} source={source} item={seen} plays="Play" film={Boolean(last)} />
        </section>
      )}
    </main>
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
      <p className="judge-line" role="status">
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
      <p className="seconds-ready">
        <strong>
          {ready} of {all}
        </strong>{" "}
        seconds ready
      </p>
      <progress value={ready} max={all} aria-label="Seconds ready" />
      {/* All pictures are there: what is left is to pack them. */}
      {ready === all ? (
        <p className="judge-line">Now they become one file.</p>
      ) : (
        of.left !== undefined && <p className="judge-line">{leftIn(of.left)}</p>
      )}
    </>
  );
}
