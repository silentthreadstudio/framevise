/**
 * The one place to decide: the options offered, a note, the notes kept, and words about an earlier
 * version. The two verdicts stay in view under them.
 */
import {
  type GateOption,
  ROOM_TEXT_MAX,
  type RoomGate,
  type RoomSubmission,
  type Verdict,
} from "@framevise/spec";
import { type ComponentProps, Fragment, type ReactNode } from "react";
import { Button, Field, Notice } from "../../shared/ui/index.ts";
import type { Draft, DraftNote, Earlier, Update } from "./draft.ts";
import { type Hold, type Readiness, TICK_DUE } from "./model.ts";
import { LoadAgain } from "./Notices.tsx";

export interface DecisionProps {
  gate: RoomGate;
  draft: Draft;
  onDraft: Update;
  readiness: Readiness;
  /** Whether earlier words about a still still have that still to go back to. */
  canPutBack(word: Earlier): boolean;
  onPutBack(word: Earlier): void;
  onShowOpen(): void;
  /** Where a kept note's region is, in words. */
  where(note: DraftNote): string | undefined;
  /** What scrolls with the decision, above the verdicts. */
  children?: ReactNode;
  /** Files that cannot be shown or checked here, which the owner must say they have seen. */
  toLook: readonly string[];
  seenOutside: boolean;
  onSeenOutside(seen: boolean): void;
  sending: boolean;
  /** Every file and fault that holds the approval back. */
  holds?: readonly Hold[];
  /** Given while loading the files again may help, or is under way. */
  loadAgain?: { busy: boolean; onPress(): void };
  /** Load again brought everything. */
  reloaded?: boolean;
  error?: string;
  onDecide(verdict: Verdict): void;
}

export const DECISION_ID = "decision";
export const VERDICT_ID = "verdict";
/** Stays while its words change, so focus put there is not lost. */
export const WHY_ID = "why-not";

export function Decision(props: DecisionProps) {
  const { gate, draft, readiness, onDraft } = props;
  const { gate: row, options = [] } = gate;
  const { holds, loadAgain, reloaded } = props;
  const notice = { holds, loadAgain, reloaded };
  if (row.status !== "pending") {
    return (
      <div className="decide-body">
        {row.status === "decided" ? (
          <Decided gate={gate} />
        ) : (
          <p id={VERDICT_ID} tabIndex={-1}>
            This gate was skipped in lab mode. There is nothing to decide.
          </p>
        )}
        <WhyNot {...notice} reasons={[]} />
        <EarlierWords {...props} />
        {props.children}
      </div>
    );
  }

  const open =
    draft.open &&
    `A note on ${draft.open.moment}, ${draft.open.format} is still open. Keep it or cancel it.`;
  const blocked = readiness.all ?? open ?? (props.sending ? "Sending your decision." : undefined);
  const needsPick = options.length > 0 && !draft.pick ? "Pick an option to approve." : undefined;
  const unsaid =
    !draft.note.trim() && draft.notes.length === 0
      ? "To ask for changes, write what to change."
      : undefined;
  // What is wrong with the submission is said even while asking for changes is open.
  const held = (props.holds?.length ?? 0) > 0;
  // The names to tick for are listed in the tick, so the box below does not list them again.
  const tickDue = props.toLook.length > 0 && !props.seenOutside;
  const approval = tickDue ? TICK_DUE : held ? undefined : (readiness.approve ?? needsPick);
  const reasons = blocked ? [blocked] : [approval, unsaid].filter((r) => r !== undefined);

  return (
    <form className="decide" onSubmit={(event) => event.preventDefault()}>
      <div className="decide-body">
        {options.length > 0 && (
          <Options
            options={options}
            critics={gate.submission?.critics}
            unreadable={gate.submission?.criticsUnreadable}
            draft={draft}
            onDraft={onDraft}
          />
        )}
        {options.length === 0 && gate.submission?.criticsUnreadable && <Unreadable />}
        <NotOffered options={options} critics={gate.submission?.critics} />
        <Field label="Note">
          <textarea
            rows={4}
            maxLength={ROOM_TEXT_MAX}
            value={draft.note}
            onChange={(event) => {
              const note = event.target.value;
              onDraft((d) => ({ ...d, note }));
            }}
          />
        </Field>
        {draft.notes.length > 0 && (
          <div>
            <h3>Notes on stills, sent with your decision</h3>
            <ul className="kept">
              {draft.notes.map((note) => (
                <li key={note.key}>
                  <p>
                    <strong>
                      {note.moment} · {note.format}
                    </strong>
                    {note.region && <span className="muted"> {props.where(note)}</span>}
                  </p>
                  <p>{note.text}</p>
                  <Button
                    variant="quiet"
                    onClick={() =>
                      onDraft((d) => ({ ...d, notes: d.notes.filter((n) => n.key !== note.key) }))
                    }
                  >
                    Remove
                    <span className="sr-only">
                      {" "}
                      note on {note.moment}, {note.format}
                    </span>
                  </Button>
                </li>
              ))}
            </ul>
          </div>
        )}
        <EarlierWords {...props} />
        {props.toLook.length > 0 && (
          <label className="check">
            <input
              type="checkbox"
              checked={props.seenOutside}
              onChange={(event) => props.onSeenOutside(event.target.checked)}
            />
            <span>
              I have looked at {props.toLook.length === 1 ? "it" : "them"}, opened another way:
              {props.toLook.map((name) => (
                <span key={name} className="seen-file">
                  {name}
                </span>
              ))}
            </span>
          </label>
        )}
        {props.children}
      </div>
      <div className="decide-foot">
        {props.error && (
          <Notice tone="bad" role="alert">
            {props.error}
          </Notice>
        )}
        <div className="verdicts">
          <Button
            variant="decide"
            disabled={Boolean(blocked || readiness.approve || needsPick)}
            aria-describedby="why-not"
            onClick={() => props.onDecide("approve")}
          >
            Approve
          </Button>
          <button
            type="button"
            className="secondary"
            disabled={Boolean(blocked || unsaid)}
            aria-describedby="why-not"
            onClick={() => props.onDecide("changes")}
          >
            Ask for changes
          </button>
        </div>
        <WhyNot {...notice} reasons={reasons}>
          {draft.open && !readiness.all && (
            <Button variant="quiet" onClick={props.onShowOpen}>
              Go to the open note
            </Button>
          )}
        </WhyNot>
      </div>
    </form>
  );
}

/** Why a verdict is off, and the one notice of what is wrong with the files. */
function WhyNot(props: {
  holds?: DecisionProps["holds"] | undefined;
  loadAgain?: DecisionProps["loadAgain"] | undefined;
  reloaded?: boolean | undefined;
  reasons: readonly string[];
  children?: ReactNode;
}) {
  const { holds = [], loadAgain, reasons } = props;
  return (
    <div id={WHY_ID} tabIndex={-1} className="muted why-not" aria-live="polite">
      {reasons.map((reason) => (
        <p key={reason}>{reason}</p>
      ))}
      {props.children}
      {props.reloaded && <p>Everything loaded this time.</p>}
      {(holds.length > 0 || loadAgain) && (
        // With nothing left to say, the button stands alone.
        <Holds
          said={holds.length > 0 || loadAgain?.busy === true}
          className={loadAgain ? "holds broken" : "holds"}
        >
          {loadAgain?.busy && <p>Loading the files again.</p>}
          {loadAgain && <LoadAgain {...loadAgain} />}
          {holds.map((hold) => (
            <p key={hold.say}>
              {hold.say}
              {hold.files.map((file) => (
                <span key={file} className="seen-file">
                  {file}
                </span>
              ))}
            </p>
          ))}
        </Holds>
      )}
    </div>
  );
}

/** The box of what holds the approval back: a notice of a fault once it has words. */
function Holds({ said, className, children }: { said: boolean } & ComponentProps<"div">) {
  if (!said) return <div className={className}>{children}</div>;
  return (
    <Notice as="div" tone="bad" className={className}>
      {children}
    </Notice>
  );
}

/** Words about an earlier version: kept, and never sent unless the person puts them back. */
function EarlierWords({ gate, draft, onDraft, canPutBack, onPutBack }: DecisionProps) {
  if (draft.earlier.length === 0) return null;
  return (
    <div className="earlier">
      <h3>Written about an earlier version, not sent</h3>
      <ul className="kept">
        {draft.earlier.map((word) => {
          const about = word.moment ? `${word.moment} · ${word.format}` : "Note";
          return (
            <li key={word.key}>
              <p>
                <strong>{about}</strong>
              </p>
              <p className="said-before">{word.text}</p>
              <div className="row">
                {gate.gate.status === "pending" && canPutBack(word) && (
                  <Button variant="quiet" onClick={() => onPutBack(word)}>
                    Put it back<span className="sr-only"> ({about})</span>
                  </Button>
                )}
                <Button
                  variant="quiet"
                  onClick={() =>
                    onDraft((d) => ({ ...d, earlier: d.earlier.filter((e) => e.key !== word.key) }))
                  }
                >
                  Discard<span className="sr-only"> ({about})</span>
                </Button>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

type Critics = RoomSubmission["critics"];

/**
 * What the critic said against an option, and that its author judged it. A pass says nothing, so an
 * option left out where others were judged says that it was.
 */
function Judged({ id, critics }: { id: string; critics: Critics }) {
  if (!critics) return null;
  const critic = critics.find((c) => c.id === id);
  if (!critic) {
    return (
      <>
        {" "}
        <br />
        No critic's word on this option.
      </>
    );
  }
  return (
    <>
      {critic.failed.map(({ question, why }) => (
        <Fragment key={`${question} ${why}`}>
          {" "}
          <br />
          <span className="critic">
            <strong style={{ fontWeight: 600 }}>Flagged, {question}:</strong> {why}
          </span>
        </Fragment>
      ))}
      {critic.by === "author" && (
        <>
          {" "}
          <br />
          <span className="muted">Judged by its author, not a separate critic.</span>
        </>
      )}
    </>
  );
}

const UNREAD_ID = "critics-unreadable";

function Unreadable() {
  return (
    <Notice tone="bad" id={UNREAD_ID}>
      The critic's word on these options cannot be read from concept.json.
    </Notice>
  );
}

/**
 * A judgement with no option here to stand beside, as when a lab film's concept offered none: an
 * option that failed, or that its author judged, is said all the same.
 */
function NotOffered({ options, critics }: { options: readonly GateOption[]; critics: Critics }) {
  const unseen = critics?.filter(
    (c) => (c.failed.length > 0 || c.by === "author") && !options.some((o) => o.id === c.id),
  );
  if (!unseen?.length) return null;
  return (
    <div className="notice">
      <p>In concept.json, not offered here:</p>
      <ul className="offered">
        {unseen.map(({ id }) => (
          <li key={id}>
            <strong>{id}</strong>
            <Judged id={id} critics={critics} />
          </li>
        ))}
      </ul>
    </div>
  );
}

function Options(props: {
  options: readonly GateOption[];
  critics: Critics;
  unreadable: boolean | undefined;
  draft: Draft;
  onDraft: Update;
}) {
  return (
    <fieldset className="options" aria-describedby={props.unreadable ? UNREAD_ID : undefined}>
      <legend>Pick one</legend>
      {props.unreadable && <Unreadable />}
      {props.options.map(({ id, line }) => (
        <label key={id}>
          <input
            type="radio"
            name="pick"
            value={id}
            checked={props.draft.pick === id}
            onChange={() => props.onDraft((d) => ({ ...d, pick: id }))}
          />
          <span>
            <strong>{id}</strong> {line}
            <Judged id={id} critics={props.critics} />
          </span>
        </label>
      ))}
    </fieldset>
  );
}

/** The day and the minute: a second says nothing to the owner. */
const when = (at: string) =>
  new Date(at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

function Decided({ gate }: { gate: RoomGate }) {
  const { gate: row, options = [] } = gate;
  if (row.status !== "decided") return null;
  const { verdict, note, pick, at } = row.decision;
  return (
    <div className="decided">
      <p className="verdict" id={VERDICT_ID} tabIndex={-1} data-verdict={verdict}>
        {verdict === "approve" ? "Approved" : "Changes asked"}
      </p>
      <p className="muted">{when(at)}</p>
      {note && <p className="said">{note}</p>}
      {gate.submission?.criticsUnreadable && <Unreadable />}
      {options.length > 0 && (
        <ul className="offered">
          {options.map(({ id, line }) => (
            <li key={id}>
              <strong>{id}</strong> {line}
              {pick === id && <span className="picked"> Picked</span>}
              <Judged id={id} critics={gate.submission?.critics} />
            </li>
          ))}
        </ul>
      )}
      <NotOffered options={options} critics={gate.submission?.critics} />
      <p className="muted on-disk">The files shown are the ones on disk now.</p>
    </div>
  );
}
