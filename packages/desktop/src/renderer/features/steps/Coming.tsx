/**
 * The wait for the looks and for the big moment: the moment of the plan they are made of, large as
 * he said yes to it, and who is at work on what.
 */
import type { CSSProperties } from "react";
import { type StepViewProps, Told, ToTheTeam, useHeading } from "./Around.tsx";
import { AtWork } from "./AtWork.tsx";
import { SkipToAnswer, ratioOf as shapeOf } from "./Intent.tsx";
import { TALL } from "./Stage.tsx";
import { YourNotes } from "./YourNotes.tsx";

export function Coming(props: StepViewProps) {
  const { step, detail, client, online, version } = props;
  const { gates, film, work } = detail;
  const heading = useHeading(undefined);
  const shownOf = (stage: string) =>
    gates.find(({ gate }) => gate.stage === stage && gate.status === "decided")?.submission?.shown;
  const plan = shownOf("plan");
  const big = plan?.sheet.moments?.find((one) => one.big);
  const { w, h } = plan?.media.find(({ path }) => path === big?.file) ?? {};
  const ratio = w && h ? w / h : shapeOf(shownOf("intent")?.sheet.format ?? plan?.sheet.format);
  const looks = gates.find(({ gate }) => gate.stage === "looks")?.gate;
  const picked = shownOf("looks")?.sheet.answers?.find(
    ({ id }) => looks?.status === "decided" && id === looks.decision?.pick,
  );
  return (
    <main className={big ? "step-page two" : "step-page"}>
      <div className="pane judge">
        <SkipToAnswer />
        <Told stale={props.stale} failed={false} onRetry={props.onRetry} online={online} />
        <h1 ref={heading} tabIndex={-1}>
          {step === "looks" ? "The looks come here" : "The big moment comes here"}
        </h1>
        <p className="judge-line">
          {step === "looks"
            ? "Two or three of them, and you pick one."
            : picked
              ? `In the look you took: ${picked.title}.`
              : "It plays here, with its sound."}
        </p>
        <AtWork work={work} />
        <ToTheTeam notes={detail.notes} step={step} />
        <YourNotes />
      </div>
      {big && (
        <section className="watch judged" tabIndex={-1} aria-label="The big moment of your plan">
          <ul
            className="looks moments"
            data-tall={ratio < TALL ? "" : undefined}
            style={{ "--ratio": ratio, "--n": 1 } as CSSProperties}
          >
            <li>
              <img
                className="planned"
                src={client.mediaUrl(film, big.file, `${version}.${plan?.round ?? 0}`)}
                crossOrigin="anonymous"
                alt={big.see}
              />
              <span className="look-number">The big moment: {big.title}</span>
            </li>
          </ul>
        </section>
      )}
    </main>
  );
}
