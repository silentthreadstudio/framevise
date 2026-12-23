/**
 * `POST /v0/import` on the engine's API handler, in process, with a fresh journal and engine home
 * per test: the made-up lab (`../film/mini-lab.ts`) becomes a registered film whose recorded
 * approvals are decided gates with `source: imported` and whose other lab work is run ahead of its
 * gates in lab mode.
 */
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe } from "node:test";
import { type Gate, ImportResponse, StatusResponse } from "@framevise/spec";
import { openFilms } from "../../src/api/films.ts";
import { createApi } from "../../src/api/server.ts";
import { enginePaths } from "../../src/client/index.ts";
import { type Journal, openJournal } from "../../src/journal/index.ts";
import { type MiniLab, writeMiniLab } from "../film/mini-lab.ts";
import { test } from "../helpers/spawning.ts";

let tmp: string;
let mini: MiniLab;
let journal: Journal;
let api: (path: string, body: unknown) => Promise<{ status: number; body: unknown }>;

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), "fv-api-import-"));
  mini = writeMiniLab(join(tmp, "repo"));
  const home = join(tmp, "home");
  const paths = enginePaths(home);
  journal = openJournal(paths.journal);
  const log = () => {};
  const films = openFilms({ journal, registry: paths.registry, onProjectionError: log, log });
  const handler = createApi({
    info: { protocol: 0, version: "0.0.0", pid: process.pid },
    journal,
    films,
    home,
    page: { origin: "http://127.0.0.1:1", token: "t" },
    log,
  });
  api = async (path, body) => {
    const request = new Request(`http://engine/v0/${path}`, {
      method: "POST",
      body: JSON.stringify(body),
    });
    const response = await handler(request);
    return { status: response.status, body: await response.json() };
  };
});
afterEach(() => {
  journal.close();
  rmSync(tmp, { recursive: true, force: true });
});

const to = () => join(tmp, "films", "hashmap");
const doImport = () => api("import", { from: mini.lab, to: to() });
const summary = (g: Gate) =>
  g.status === "decided"
    ? `${g.stage}:${g.decision.verdict}:${g.decision.source}`
    : `${g.stage}:${g.status}`;

describe("POST /v0/import", () => {
  test("journals the approvals as imported decisions and the rest as lab skips", async () => {
    const { status, body } = await doImport();
    assert.equal(status, 200, JSON.stringify(body));
    const answer = ImportResponse.parse(body);
    assert.equal(answer.film, "hashmap");
    assert.deepEqual(answer.gates.map(summary), [
      "research:skipped",
      "concept:approve:imported",
      "look:skipped",
      "styleframes:approve:imported",
      "script:skipped",
      "beat:approve:imported",
    ]);
    assert.deepEqual(
      answer.gates.map((g) => g.gate_id),
      ["research", "concept", "look", "styleframes", "voice", "beat"].map((g) => `hashmap.${g}`),
    );
  });

  test("registers the film, which the engine then serves in lab mode at the build step", async () => {
    await doImport();
    const registry = JSON.parse(readFileSync(enginePaths(join(tmp, "home")).registry, "utf8"));
    assert.equal(registry.films.length, 1);
    assert.equal(registry.films[0].definition.mode, "lab");
    const { status, body } = await api("status", { film: to() });
    assert.equal(status, 200, JSON.stringify(body));
    const s = StatusResponse.parse(body);
    assert.equal(s.mode, "lab");
    assert.equal(s.stage, "build");
    assert.equal(
      s.gates.find((g) => g.stage === "film"),
      undefined,
      "the film gate stays unopened",
    );
  });

  test("projects the imported decisions into the film folder with their source", async () => {
    const { body } = await doImport();
    const dir = ImportResponse.parse(body).dir;
    const concept = JSON.parse(readFileSync(join(dir, "decisions", "concept.json"), "utf8"));
    assert.equal(concept.status, "decided");
    assert.equal(concept.decisions[0].source, "imported");
    assert.match(concept.decisions[0].note, /lab decision 62/);
  });

  test("journals lab decision 90 as an open note on the voice, not as an approval", async () => {
    const { body } = await doImport();
    const voice = ImportResponse.parse(body).gates.find((g) => g.gate_id === "hashmap.voice");
    assert.equal(voice?.status, "skipped");
    const [note, ...rest] = journal.notes("hashmap");
    assert.equal(rest.length, 0);
    assert.equal(note?.state, "open");
    assert.match(note?.text ?? "", /lab decision 90.*free local voice sounds dead/s);
    assert.match(note?.text ?? "", /stays optional \(D51\)/);
    const dir = ImportResponse.parse(body).dir;
    assert.equal(
      JSON.parse(readFileSync(join(dir, "notes", `${note?.id}.json`), "utf8")).id,
      note?.id,
    );
  });

  test("refuses a second import of a film the journal already holds", async () => {
    await doImport();
    const { status, body } = await api("import", { from: mini.lab, to: join(tmp, "again") });
    assert.equal(status, 422);
    assert.match((body as { message: string }).message, /already holds a film hashmap/);
  });

  test("refuses a request without a target folder before reading anything", async () => {
    const { status, body } = await api("import", { from: mini.lab });
    assert.equal(status, 422);
    assert.equal((body as { error: string }).error, "validation");
  });
});
