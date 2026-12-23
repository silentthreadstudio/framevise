/**
 * What the agent may do to a note: hand its fix to the owner. A note goes from open to ready here
 * and no further; no route closes one, which only the owner does.
 */
import { existsSync, statSync } from "node:fs";
import type { Note, NoteReadyRequest } from "@framevise/spec";
import { filmPath } from "../film/confine.ts";
import type { Journal } from "../journal/index.ts";
import { RefusalError } from "../process/index.ts";
import type { Film } from "./films.ts";

/**
 * Marks the open note ready with its fix and the line about it. The same request again answers the
 * note as it is, so a lost answer may be asked for twice.
 */
export function readyNote(
  journal: Journal,
  film: Film,
  { note_id, fix, say }: NoteReadyRequest,
): Note {
  const note = journal.notes(film.slug).find((n) => n.id === note_id);
  if (!note) {
    throw new RefusalError({
      error: "not_found",
      message: `no note ${JSON.stringify(note_id)} on ${film.slug}; framevise note list names them`,
    });
  }
  if (note.state === "ready" && note.fix === fix && note.reply === say) return note;
  if (note.state !== "open") {
    throw new RefusalError({
      error: "out_of_order",
      message:
        note.state === "ready"
          ? `note ${note.id} is already ready and waits on the owner`
          : `the owner closed note ${note.id}`,
    });
  }
  const path = filmPath(film.dir, fix);
  if (!existsSync(path) || !statSync(path).isFile()) {
    throw new RefusalError({
      error: "validation",
      message: `--fix names no file of the film: ${JSON.stringify(fix)}`,
    });
  }
  return film.process.putNote({ ...note, state: "ready", fix, reply: say });
}
