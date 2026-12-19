/**
 * The Db port (S6): the small SQL surface the journal needs, so one journal runs on `bun:sqlite`
 * and on `node:sqlite` (ADR 001, AC11). Each runtime adapter in this folder implements it.
 */

/** A value SQLite binds or returns, as both runtimes read it with their default options. */
export type SqlValue = string | number | bigint | null | Uint8Array;

export type Row = Record<string, SqlValue>;

export interface Statement {
  /** Runs the statement and returns the rowid it inserted (0 when it inserted nothing). */
  run(...params: SqlValue[]): number;
  /** The first row, or `undefined` when there is none. */
  get(...params: SqlValue[]): Row | undefined;
  all(...params: SqlValue[]): Row[];
}

export interface Db {
  /** Runs one or more statements that take no parameters. */
  exec(sql: string): void;
  prepare(sql: string): Statement;
  /** Whether the connection is inside a transaction (BEGIN with no COMMIT or ROLLBACK yet). */
  inTransaction(): boolean;
  /** Releases the file at once (and any lock on it). A second call does nothing. */
  close(): void;
}

/** Opens (and creates) the SQLite file at `path`. */
export type OpenDb = (path: string) => Db;
