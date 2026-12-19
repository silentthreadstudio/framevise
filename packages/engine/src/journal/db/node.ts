/** The Db port on `node:sqlite`: the Node twin (AC11), which Bun can load as well. */
import { DatabaseSync } from "node:sqlite";
import type { Db, OpenDb, Row } from "./port.ts";

export const openDb: OpenDb = (path) => {
  const db = new DatabaseSync(path);
  return {
    exec: (sql) => db.exec(sql),
    prepare(sql) {
      const stmt = db.prepare(sql);
      return {
        run: (...params) => Number(stmt.run(...params).lastInsertRowid),
        get: (...params) => stmt.get(...params) as Row | undefined,
        all: (...params) => stmt.all(...params) as Row[],
      };
    },
    inTransaction: () => db.isTransaction,
    close: () => {
      if (db.isOpen) db.close();
    },
  } satisfies Db;
};
