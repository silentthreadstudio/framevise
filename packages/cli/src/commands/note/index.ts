/**
 * `framevise note list|ready|close`. `list` says each of the film's notes in words; `ready` hands a
 * fix to the owner with one line on what changed; `close` is only ever refused, since closing a
 * note is the owner's, and says so.
 */
import { SAY_MAX } from "@framevise/spec";
import { findFilm, linkEngine } from "../../engine-link/index.ts";
import type { Command } from "../../main.ts";
import { EXIT, UsageError } from "../../output/index.ts";
import { formatSizes, inWords } from "./words.ts";

const READY = 'framevise note ready <note_id> --fix <path> --say "<one line>"';

const list: Command = {
  usage: "[--film <dir>] [--json]",
  run: async ({ positionals, values }) => {
    if (positionals.length > 0) throw new UsageError("framevise note list takes no argument");
    const film = findFilm(values.film as string | undefined);
    const engine = await linkEngine();
    const status = await engine.status({ film });
    const sizes = formatSizes(film);
    return {
      body: {
        film: status.film,
        film_is_at_step: status.stage,
        open: status.notes.filter((n) => n.state === "open").length,
        notes: status.notes.map((note) => inWords(note, sizes)),
      },
    };
  },
};

const ready: Command = {
  usage: '<note_id> --fix <path> --say "<one line>" [--film <dir>] [--json]',
  options: { fix: { type: "string" }, say: { type: "string" } },
  run: async ({ positionals, values }) => {
    const [noteId, ...extra] = positionals;
    if (noteId === undefined || extra.length > 0) throw new UsageError(READY);
    const fix = values.fix as string | undefined;
    const say = values.say as string | undefined;
    if (!fix) {
      throw new UsageError(
        `add --fix <path>, the file you changed, from the film folder: ${READY}. Nothing changed.`,
      );
    }
    if (!say?.trim()) {
      throw new UsageError(
        `add --say "<one line>": what you changed, as the owner will read it: ${READY}. ` +
          "Nothing changed.",
      );
    }
    if (say.length > SAY_MAX) {
      throw new UsageError(
        `--say takes one line of at most ${SAY_MAX} characters, and this has ${say.length}. ` +
          "Nothing changed.",
      );
    }
    const film = findFilm(values.film as string | undefined);
    const engine = await linkEngine();
    const note = await engine.noteReady({ film, note_id: noteId, fix, say });
    return { body: inWords(note, formatSizes(film)) };
  },
};

const close: Command = {
  usage: "<note_id>",
  run: async () => ({
    body: {
      error: "out_of_order",
      message:
        "Only the owner closes a note, in the framevise app, after seeing the fix. " +
        `Nothing changed. Hand your fix to them with ${READY}.`,
    },
    exit: EXIT.refused,
  }),
};

const note: Command = { subcommands: { list, ready, close } };

export default note;
