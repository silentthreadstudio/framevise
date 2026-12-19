/**
 * `POST /v0/import` while other requests arrive, on the made-up lab: the engine keeps answering
 * them while an import copies the lab.
 */
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, test } from "node:test";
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
