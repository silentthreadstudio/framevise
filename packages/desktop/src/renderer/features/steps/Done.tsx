/** The film has its yes: where its files are, the small one for the phone, and whom to name. */
import type { Decision, RoomFinished, Sheet } from "@framevise/spec";
import { useState } from "react";
import { Button, Icon } from "../../shared/ui/index.ts";
import { clock } from "../../shared/words.ts";
import type { StepViewProps } from "./Around.tsx";
import { Said } from "./Said.tsx";

export function Done(props: { page: StepViewProps; sheet: Sheet; decision: Decision }) {
  const { page, sheet, decision } = props;
  const { finished } = page.detail;
  return (
    <>
      <h1 tabIndex={-1}>Your film is done</h1>
      <p className="judge-line">You can still ask for one more change.</p>
      {finished && (
        <div className="done-files">
          <section className="done-card">
            <div className="done-words">
              <h2 dir="auto">{finished.film.path.split("/").at(-1)}</h2>
              <p>{whereIt(finished)}</p>
            </div>
            <Reveal page={page} what="film" path={pathOf(finished, finished.film)} />
          </section>
          <PhoneCopy page={page} of={finished} />
        </div>
      )}
      {sheet.credit && <Credit line={sheet.credit} />}
      <Said decision={decision} picked={undefined} notes={[]} place={() => undefined} />
    </>
  );
}

/** How long it is and where it lies; the whole path is the tooltip of "Show in Finder". */
function whereIt({ film: { seconds } }: RoomFinished): string {
  if (seconds === undefined) return "In the folder of the film";
  const long = seconds < 90 ? `${Math.round(seconds)} seconds` : `${clock(seconds)} minutes`;
  return `${long}, in the folder of the film`;
}

/** What the small copy weighs; the usual messengers take 16 MB. */
export function weighs(bytes: number): string {
  const mb = Math.max(1, Math.round(bytes / 1e6));
  return `${mb} MB${mb <= 16 ? ", easy to send" : ""}`;
}

/** The small copy, one line beside the film's own, with its picture. */
function PhoneCopy({ page, of }: { page: StepViewProps; of: RoomFinished }) {
  const { client, detail, version } = page;
  const { phone } = of;
  const there = typeof phone === "object" ? phone : undefined;
  return (
    <section className="done-card phone-copy">
      {there && (
        <video
          crossOrigin="anonymous"
          src={`${client.mediaUrl(detail.film, there.path, `${version}.${there.bytes}`)}#t=${(of.film.seconds ?? 0) * 0.9}`}
          muted
          preload="metadata"
          tabIndex={-1}
          aria-hidden="true"
        />
      )}
      <div className="done-words">
        <h2>Small copy for the phone</h2>
        <p role="status">
          {there
            ? weighs(there.bytes)
            : phone === "making"
              ? "It is being made."
              : "It could not be made. Ask the Director in the chat for one."}
        </p>
      </div>
      {there && <Reveal page={page} what="phone" path={pathOf(of, there)} />}
    </section>
  );
}

const pathOf = ({ folder }: RoomFinished, { path }: { path: string }) =>
  `${folder}/${path.split("/").at(-1)}`;

function Reveal(props: { page: StepViewProps; what: "film" | "phone"; path: string }) {
  const { page, what, path } = props;
  const { client, detail, online } = page;
  const [failed, setFailed] = useState("");
  return (
    <>
      <Button
        className="done-key"
        aria-label={`Show in Finder: ${what === "film" ? "the film" : "the phone copy"}`}
        title={path}
        disabled={!online}
        onClick={() => {
          setFailed("");
          client
            .reveal(detail.film, what)
            .catch((e: unknown) => setFailed(e instanceof Error ? e.message : String(e)));
        }}
      >
        <Icon name="folder" />
        Show in Finder
      </Button>
      {failed && <p role="alert">{failed}</p>}
    </>
  );
}

function Credit({ line }: { line: string }) {
  const [copied, setCopied] = useState("");
  return (
    <section className="done-card done-credit">
      <div className="done-words">
        <h2>Name the song when you post it</h2>
        <p dir="auto">{line}</p>
      </div>
      <Button
        className="done-key"
        aria-label="Copy the line"
        onClick={() =>
          navigator.clipboard.writeText(line).then(
            () => setCopied("Copied"),
            () => setCopied("Press Command-C"),
          )
        }
      >
        <Icon name={copied === "Copied" ? "done" : "copy"} />
        {copied || "Copy"}
      </Button>
    </section>
  );
}
