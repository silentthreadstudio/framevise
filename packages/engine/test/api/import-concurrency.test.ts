/**
 * `POST /v0/import` while other requests arrive, on the made-up lab: the engine keeps answering
 * them while an import copies the lab, and refuses a second import of the same film id or into
 * the same folder until the first is done.
 */
import assert from "node:assert/strict";
import { readdirSync, renameSync } from "node:fs";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, test } from "node:test";
import { writeMiniLab } from "../film/mini-lab.ts";
import { type ImportHome, importHome } from "./import-home.ts";

let h: ImportHome;
beforeEach(() => {
  h = importHome();
});
afterEach(() => h.done());

describe("POST /v0/import runs alongside other requests", () => {
  test("answers another request before a running import is done", async () => {
    const api = h.engine();
    let imported = false;
    const running = api("import", { from: h.lab, to: h.target }).then((r) => {
      imported = true;
      return r;
    });
    const other = await api("status", { film: h.target });
    assert.equal(imported, false, "the import finished before the other request was answered");
    assert.ok(other.status >= 400 && other.status < 500, JSON.stringify(other.body));
    const r = await running;
    assert.equal(r.status, 200, JSON.stringify(r.body));
  });
});

describe("POST /v0/import keeps one writer per film id and per folder", () => {
  test("refuses a second import of the same film id while the first runs", async () => {
    const api = h.engine();
    const running = api("import", { from: h.lab, to: h.target });
    const other = join(h.tmp, "films", "other");
    const second = await api("import", { from: h.lab, to: other });
    assert.equal(second.status, 409, JSON.stringify(second.body));
    assert.equal(second.body.error, "out_of_order");
    assert.match(String(second.body.message), /import of film hashmap.* is running already/);
    const first = await running;
    assert.equal(first.status, 200, JSON.stringify(first.body));
    assert.deepEqual(h.registered(), [first.body.dir]);
  });

  test("refuses a second import into the same folder while the first runs", async () => {
    const lab = join(dirname(writeMiniLab(join(h.tmp, "repo2")).lab), "coatcheck");
    renameSync(join(dirname(lab), "hashmap"), lab);
    const api = h.engine();
    const running = api("import", { from: h.lab, to: h.target });
    const second = await api("import", { from: lab, to: h.target });
    assert.equal(second.status, 409, JSON.stringify(second.body));
    assert.match(String(second.body.message), /film coatcheck, or into .* is running already/);
    const first = await running;
    assert.equal(first.status, 200, JSON.stringify(first.body));
    assert.ok(readdirSync(h.target).includes("film.json"));
  });
});
