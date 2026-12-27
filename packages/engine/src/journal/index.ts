/** engine/journal: the single writer's SQLite store (ADR 001, S6). */
export type { Db, OpenDb, Row, SqlValue, Statement } from "./db/port.ts";
export {
  type DecisionEntry,
  type HostRow,
  type Journal,
  JournalBusyError,
  JournalClosedError,
  JournalStuckError,
  openJournal,
} from "./journal.ts";
export { MIGRATIONS, SCHEMA_VERSION } from "./migrations.ts";
