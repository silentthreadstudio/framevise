/** The one place to decide: the options offered, a note, the notes kept, approve or ask for changes. */
import { type GateOption, ROOM_TEXT_MAX, type RoomGate, type Verdict } from "@framevise/spec";
import { count, type Draft, type Readiness } from "./model.ts";

export interface DecisionProps {
  gate: RoomGate;
  draft: Draft;
  onDraft(draft: Draft): void;
  readiness: Readiness;
  /** Some submitted files cannot be shown, and the owner must say they have seen them. */
  unshown: number;
  seenOutside: boolean;
  onSeenOutside(seen: boolean): void;
  sending: boolean;
  error?: string;
  onDecide(verdict: Verdict): void;
}

export const DECISION_ID = "decision";

export function Decision(props: DecisionProps) {
  const { gate, draft, readiness } = props;
  const { gate: row, options = [] } = gate;
  if (row.status === "decided") return <Decided gate={gate} />;
  if (row.status === "skipped") {
    return <p>This gate was skipped in lab mode. There is nothing to decide.</p>;
  }

  const blocked = readiness.all ?? (props.sending ? "Sending your decision." : undefined);
  const needsPick = options.length > 0 && !draft.pick ? "Pick an option to approve." : undefined;
  const unsaid =
    !draft.note.trim() && draft.notes.length === 0
      ? "To ask for changes, write what to change."
      : undefined;
  const reasons = blocked ? [blocked] : [readiness.approve ?? needsPick, unsaid].filter(Boolean);

  return (
    <form className="decide" onSubmit={(event) => event.preventDefault()}>
      {options.length > 0 && <Options options={options} draft={draft} onDraft={props.onDraft} />}
      <label className="field">
        Note
        <textarea
          rows={4}
          maxLength={ROOM_TEXT_MAX}
          value={draft.note}
          onChange={(event) => props.onDraft({ ...draft, note: event.target.value })}
        />
      </label>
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
                  {note.region && (
                    <span className="muted">
                      {" "}
                      {`at ${note.region.x}, ${note.region.y}, ${note.region.w} × ${note.region.h}`}
                    </span>
                  )}
                </p>
                <p>{note.text}</p>
                <button
                  type="button"
                  className="quiet"
                  onClick={() =>
                    props.onDraft({
                      ...draft,
                      notes: draft.notes.filter((n) => n.key !== note.key),
                    })
                  }
                >
                  Remove
                  <span className="sr-only">
                    {" "}
                    note on {note.moment}, {note.format}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {props.unshown > 0 && (
        <label className="check">
          <input
            type="checkbox"
            checked={props.seenOutside}
            onChange={(event) => props.onSeenOutside(event.target.checked)}
          />
          I have looked at the {count(props.unshown, "file")} this room cannot show.
        </label>
      )}
      {props.error && (
        <p className="notice bad" role="alert">
          {props.error}
        </p>
      )}
      <div className="verdicts">
        <button
          type="button"
          className="primary"
          disabled={Boolean(blocked || readiness.approve || needsPick)}
          aria-describedby="why-not"
          onClick={() => props.onDecide("approve")}
        >
          Approve
        </button>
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
      <div id="why-not" className="muted" aria-live="polite">
        {reasons.map((reason) => (
          <p key={reason}>{reason}</p>
        ))}
      </div>
    </form>
  );
}

function Options(props: {
  options: readonly GateOption[];
  draft: Draft;
  onDraft(draft: Draft): void;
}) {
  return (
    <fieldset className="options">
      <legend>Pick one</legend>
      {props.options.map(({ id, line }) => (
        <label key={id}>
          <input
            type="radio"
            name="pick"
            value={id}
            checked={props.draft.pick === id}
            onChange={() => props.onDraft({ ...props.draft, pick: id })}
          />
          <span>
            <strong>{id}</strong> {line}
          </span>
        </label>
      ))}
    </fieldset>
  );
}

function Decided({ gate }: { gate: RoomGate }) {
  const { gate: row, options = [] } = gate;
  if (row.status !== "decided") return null;
  const { verdict, note, pick, at } = row.decision;
  return (
    <div className="decided" role="status">
      <p className="verdict" data-verdict={verdict}>
        {verdict === "approve" ? "Approved" : "Changes asked"}
      </p>
      <p className="muted">{new Date(at).toLocaleString()}</p>
      {note && <p className="said">{note}</p>}
      {options.length > 0 && (
        <ul className="offered">
          {options.map(({ id, line }) => (
            <li key={id}>
              <strong>{id}</strong> {line}
              {pick === id && <span className="picked"> Picked</span>}
            </li>
          ))}
        </ul>
      )}
      <p className="muted">The files shown are the ones on disk now.</p>
    </div>
  );
}
