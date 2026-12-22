/** A note on a still while it is open: its words and its region. */
import { type Box, ROOM_TEXT_MAX } from "@framevise/spec";
import type { OpenNote } from "../../shared/review/draft.ts";
import { boxProblem, regionWords, type Size } from "../../shared/review/model.ts";
import { Button, Notice } from "../../shared/ui/index.ts";

/** The longest note on a still: room is left for the moment's name in front of it. */
const NOTE_MAX = ROOM_TEXT_MAX - 140;

const NOTE_TEXT = "note-text";

/** Brings the open note form into view and into the hands. */
export function focusNote() {
  requestAnimationFrame(() => document.getElementById(NOTE_TEXT)?.focus());
}

/** The region the four fields spell: none when all are empty, NaN where one is. */
export function regionOf(fields: OpenNote["fields"]): Box | undefined {
  if (Object.values(fields).every((v) => v === "")) return undefined;
  return Object.fromEntries(
    Object.entries(fields).map(([k, v]) => [k, v === "" ? Number.NaN : Number(v)]),
  ) as Box;
}

const FIELDS = [
  ["x", "Left"],
  ["y", "Top"],
  ["w", "Width"],
  ["h", "Height"],
] as const;

/** A note and its region. The four fields are how a keyboard marks what a mouse drags. */
export function NoteForm(props: {
  title: string;
  /** The format's size; without it a note takes no region. */
  size: Size | undefined;
  value: OpenNote;
  onChange(value: OpenNote): void;
  onAdd(text: string, region: Box | undefined): void;
  onCancel(): void;
}) {
  const { title, size, value, onChange } = props;
  const region = size ? regionOf(value.fields) : undefined;
  const problem = region && size ? boxProblem(region, size) : undefined;
  const ready = /[\p{L}\p{N}\p{P}\p{S}]/u.test(value.text) && !problem;

  return (
    <form
      className="note-form"
      aria-label={title}
      onSubmit={(event) => {
        event.preventDefault();
        if (ready) props.onAdd(value.text.trim(), region);
      }}
      // Escape never throws words away; the button does.
      onKeyDown={(event) => event.key === "Escape" && !value.text.trim() && props.onCancel()}
    >
      <label>
        {title}
        <textarea
          id={NOTE_TEXT}
          rows={3}
          maxLength={NOTE_MAX}
          value={value.text}
          onChange={(event) => onChange({ ...value, text: event.target.value })}
        />
      </label>
      {size ? (
        <fieldset>
          <legend>
            Region in source pixels of {size.w} × {size.h} (optional; or drag on the still)
          </legend>
          {FIELDS.map(([key, label]) => (
            <label key={key}>
              {label}
              <input
                type="number"
                min={0}
                value={value.fields[key]}
                onChange={(event) =>
                  onChange({ ...value, fields: { ...value.fields, [key]: event.target.value } })
                }
              />
            </label>
          ))}
        </fieldset>
      ) : (
        <p className="muted">film.json could not be read, so a note here takes no region.</p>
      )}
      {problem && <Notice tone="bad">{problem}</Notice>}
      {size && region && !problem && <p className="muted">Marked: {regionWords(region, size)}</p>}
      <div className="row">
        <button type="submit" className="secondary" disabled={!ready}>
          Keep note
        </button>
        <Button variant="quiet" onClick={props.onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
