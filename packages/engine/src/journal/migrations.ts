/**
 * The journal schema, as versioned migrations that run on open (ADR 001). `PRAGMA user_version`
 * holds how many have run. Append a migration to change the schema; never edit a shipped one.
 */
import type { Db } from "./db/port.ts";

export const MIGRATIONS: readonly string[] = [
  // 1 · schema v0: one append-only log for every film in the user's journal (D3). `seq` orders
  // the log across kinds; a record's current state is its latest row for (film, kind, key).
  `CREATE TABLE log (
     seq  INTEGER PRIMARY KEY AUTOINCREMENT,
     film TEXT NOT NULL,
     kind TEXT NOT NULL,
     key  TEXT NOT NULL,
     body TEXT NOT NULL
   ) STRICT;
   CREATE INDEX log_record ON log (film, kind, key, seq);`,
];

/** The schema version this engine writes: the number of migrations. */
export const SCHEMA_VERSION = MIGRATIONS.length;

/** Brings the schema up to date inside the caller's transaction; refuses a newer journal. */
export function migrate(db: Db): void {
  const version = Number(db.prepare("PRAGMA user_version").get()?.user_version ?? 0);
  if (version > SCHEMA_VERSION) {
    throw new Error(
      `journal schema ${version} is newer than this engine's ${SCHEMA_VERSION}: update framevise`,
    );
  }
  for (const sql of MIGRATIONS.slice(version)) db.exec(sql);
  if (version < SCHEMA_VERSION) db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
}
