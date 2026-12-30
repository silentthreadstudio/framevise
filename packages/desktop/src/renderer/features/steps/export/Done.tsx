/** The film has its yes: which file of it he wants, how large each is, and the one that exports it. */
import type { ExportAs, RoomCopy, RoomFinished, Sheet } from "@framevise/spec";
import { type CSSProperties, type RefObject, useEffect, useRef, useState } from "react";
import { Button, Icon } from "../../../shared/ui/index.ts";
import type { StepViewProps } from "../Around.tsx";
import { AddToIt } from "./Adds.tsx";
import type { Done } from "./use-done.ts";
import type { Exporting } from "./use-export.ts";
import { useLong } from "./use-long.ts";
import { FILES, gives, isSame, kept, percent, placeOf, QUEUED, sizeOf } from "./words.ts";

export function DonePage(props: {
  page: StepViewProps;
  sheet: Sheet;
  heading: RefObject<HTMLHeadingElement | null>;
  done: Done;
  /** The shape of the film. */
  ratio: number;
}) {
  const { page, sheet, heading, done, ratio } = props;
  const { files, as, exporting } = done;
  /** The designs of the watermark are open. */
  const [open, setOpen] = useState(false);
  return (
    <>
      <h1 ref={heading} tabIndex={-1}>
        Your film is done.
      </h1>
      {files ? (
        <>
          <Which files={files} as={as} onPick={done.pick} />
          <AddToIt {...{ done, ratio, open }} onOpen={setOpen} online={page.online} />
        </>
      ) : (
        <p className="export-gone">
          Its file is not in the folder of the film any more. Ask the Director to make it again.
        </p>
      )}
      {sheet.credit && !(open && as !== "original") && <Credit line={sheet.credit} />}
      {files && (
        <Go {...{ files, as }} seconds={done.seconds} out={exporting} online={page.online} />
      )}
    </>
  );
}

function Which(props: { files: RoomFinished; as: ExportAs; onPick(as: ExportAs): void }) {
  const { files, as, onPick } = props;
  return (
    <fieldset className="export-which">
      <legend>Which file do you want?</legend>
      <div>
        {FILES.map((one) => (
          <label key={one.as} className="export-file">
            <input
              type="radio"
              name="export-as"
              value={one.as}
              checked={as === one.as}
              onChange={() => onPick(one.as)}
            />
            <strong>{one.name}</strong>
            <span>{one.as === "publish" && isSame(files) ? "The same file" : one.line}</span>
            <Size file={files[one.as]} />
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function Size({ file }: { file: RoomCopy }) {
  const making =
    "state" in file && file.state !== "failed" && file.state !== "unmade" ? file : undefined;
  return (
    <span className="export-size" data-making={making ? "" : undefined}>
      <b>{sizeOf(file)}</b>
      {making && <Line done={making.done ?? 0} />}
    </span>
  );
}

const Line = ({ done }: { done: number }) => (
  <i className="export-line" style={{ "--done": done } as CSSProperties} aria-hidden="true" />
);

/** The one button, and in its place what comes of it. */
function Go(props: {
  files: RoomFinished;
  as: ExportAs;
  seconds: number | undefined;
  out: Exporting;
  online: boolean;
}) {
  const { files, as, seconds, out, online } = props;
  const { state, asking } = out;
  const box = useRef<HTMLDivElement>(null);
  /** He pressed Stop: what makes the file needs a moment to end. */
  const [stopping, setStopping] = useState(false);
  const queued = useLong(state?.state === "waiting" && state.done === undefined);
  const now = asking && !state ? "asking" : (state?.state ?? "");
  // What he pressed went away with it: the keyboard goes on at what stands there now.
  const was = useRef(now);
  useEffect(() => {
    if (was.current === now) return;
    was.current = now;
    setStopping(false);
    const at = document.activeElement;
    if (at && at !== document.body) return;
    box.current?.querySelector<HTMLElement>("button")?.focus({ preventScroll: true });
  }, [now]);
  const file = files[as];

  if (state?.state === "waiting" || state?.state === "copying") {
    const waits = state.state === "waiting";
    const done = state.done ?? 0;
    const { folder } = placeOf(state.file ?? "");
    let said = waits ? "The file is being made" : `Exporting to ${folder}`;
    if (queued) said = QUEUED;
    if (stopping) said = "Stopping";
    return (
      <div ref={box} className="export-go" data-on="">
        <div className="export-far">
          <p>
            <strong role="status">{said}</strong>
            <b aria-hidden="true">{percent(done)}</b>
          </p>
          <progress
            aria-label={waits ? "How much of the file is made" : "How much is exported"}
            max={1}
            value={done}
          />
          {waits && <small>Then it goes to {folder}.</small>}
        </div>
        <Button
          aria-disabled={stopping || undefined}
          onClick={() => {
            setStopping(true);
            out.stop();
          }}
        >
          Stop
        </Button>
      </div>
    );
  }
  if (state?.state === "done") {
    const { folder, name } = placeOf(state.file ?? "");
    return (
      <div ref={box} className="export-go" data-done="">
        <p className="export-there">
          <span className="export-tick" aria-hidden="true">
            <Icon name="done" />
          </span>
          <span>
            <strong role="status">Exported to {folder}</strong>
            <small dir="auto">{name}</small>
          </span>
        </p>
        <div className="export-keys">
          <Button variant="light" onClick={out.show}>
            <Icon name="folder" />
            Show in Finder
          </Button>
          <Button
            onClick={() => {
              out.again();
              document.querySelector<HTMLElement>(".export-file input:checked")?.focus();
            }}
          >
            Export another
          </Button>
        </div>
      </div>
    );
  }
  const none = "state" in file && file.state === "failed";
  return (
    <div ref={box} className="export-go">
      <Button
        variant="decide"
        large
        disabled={none || !online}
        aria-disabled={asking || undefined}
        onClick={() => {
          if (!asking) out.start(as);
        }}
      >
        Export
      </Button>
      {state?.state === "failed" ? (
        <p className="export-trouble" role="alert">
          <Icon name="alert" />
          {state.why}
        </p>
      ) : (
        <p className="export-gives">
          <span role="status">
            {state?.state === "cancelled" ? "Nothing was exported." : gives(files, as, seconds)}
          </span>
          <span>{kept(files, as)}</span>
        </p>
      )}
    </div>
  );
}

function Credit({ line }: { line: string }) {
  const [copied, setCopied] = useState("");
  return (
    <section className="export-credit">
      <div>
        <h2>Name this when you post it</h2>
        <p dir="auto">{line}</p>
      </div>
      <Button
        aria-label={`${copied || "Copy"}: the line to name`}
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
