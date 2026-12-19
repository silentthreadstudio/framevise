/** The Db port on `bun:sqlite`: what the Bun-compiled engine runs. */
import { Database } from "bun:sqlite";
import type { Db, OpenDb, Row, SqlValue } from "./port.ts";

export const openDb: OpenDb = (path) => {
  const db = new Database(path, { create: true, readwrite: true });
  return {
    exec: (sql) => db.exec(sql),
    prepare(sql) {
      const stmt = db.prepare<Row, SqlValue[]>(sql);
      return {
        run: (...params) => Number(stmt.run(...params).lastInsertRowid),
        get: (...params) => stmt.get(...params) ?? undefined,
        all: (...params) => stmt.all(...params),
      };
    },
    inTransaction: () => db.inTransaction,
    // `true` finalizes live statements and releases the file now; the default defers the release
    // (and the journal's lock) until every statement is collected.
    close: () => db.close(true),
  } satisfies Db;
};
