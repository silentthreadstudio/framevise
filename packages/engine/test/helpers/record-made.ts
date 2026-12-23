/**
 * A program: records in an engine home's journal that framevise made the videos of a film, as they
 * lie now. Tests of other packages run it, since only the engine may write its journal.
 * The engine holds the journal while it runs, so this comes before the first connect.
 *
 *   record-made.ts <home> <film id> <film folder> <video path in the film>...
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { openJournal } from "../../src/journal/index.ts";

const [home, id, dir, ...paths] = process.argv.slice(2);
if (!home || !id || !dir || paths.length === 0) {
  throw new Error("usage: record-made.ts <home> <film id> <film folder> <video path>...");
}
const made = paths.map((path) => ({
  path,
  sha256: createHash("sha256")
    .update(readFileSync(join(dir, path)))
    .digest("hex"),
}));
const journal = openJournal(join(home, "journal.sqlite"));
try {
  journal.appendJob(id, { id: "made", kind: "assemble", status: "done", made });
} finally {
  journal.close();
}
