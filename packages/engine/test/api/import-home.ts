/**
 * A fresh made-up lab, engine home and journal for the import suites (never the private lab or
 * the real home), with an in-process API on them.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openFilms } from "../../src/api/films.ts";
import { createApi } from "../../src/api/server.ts";
import { enginePaths } from "../../src/client/index.ts";
import { type Journal, openJournal } from "../../src/journal/index.ts";
import { writeMiniLab } from "../film/mini-lab.ts";

export const quiet = () => {};

export type Api = (
  path: string,
  body: unknown,
) => Promise<{ status: number; body: Record<string, unknown> }>;

export interface ImportHome {
  tmp: string;
  /** The made-up lab, `<tmp>/repo/projects/hashmap`. */
  lab: string;
  home: string;
  journal: Journal;
  /** A film folder not made yet, outside the lab. */
  target: string;
  /** An in-process API on this home; a second call is an engine restart on the same files. */
  engine(): Api;
  /** The registry's folders; none when it was never written. */
  registered(): string[];
  /** How many stage, gate and note rows the journal holds for `slug`. */
  journalRows(slug: string): number;
  done(): void;
}

export function importHome(): ImportHome {
  const tmp = mkdtempSync(join(tmpdir(), "fv-import-"));
  const { lab } = writeMiniLab(join(tmp, "repo"));
  const home = join(tmp, "home");
  mkdirSync(home, { recursive: true });
  const paths = enginePaths(home);
  const journal = openJournal(paths.journal);
  return {
    tmp,
    lab,
    home,
    journal,
    target: join(tmp, "films", "hashmap"),
    engine() {
      const films = openFilms({
        journal,
        registry: paths.registry,
        onProjectionError: quiet,
        log: quiet,
      });
      const handler = createApi({
        info: { protocol: 0, version: "0.0.0", pid: process.pid },
        journal,
        films,
        home,
        page: { origin: "http://127.0.0.1:1", token: "t" },
        log: quiet,
      });
      return async (path, body) => {
        const response = await handler(
          new Request(`http://engine/v0/${path}`, { method: "POST", body: JSON.stringify(body) }),
        );
        return {
          status: response.status,
          body: (await response.json()) as Record<string, unknown>,
        };
      };
    },
    registered() {
      if (!existsSync(paths.registry)) return [];
      const raw = JSON.parse(readFileSync(paths.registry, "utf8")) as { films: { dir: string }[] };
      return raw.films.map((f) => f.dir);
    },
    journalRows: (slug) =>
      journal.gates(slug).length + journal.submissions(slug).length + journal.notes(slug).length,
    done() {
      journal.close();
      rmSync(tmp, { recursive: true, force: true });
    },
  };
}
