/** The gate of a page's browser, asked by another program of this Mac. */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { get } from "node:http";
import { join } from "node:path";
import { after } from "node:test";
import { type Denied, HOME, pageGate, STAGE_PAGE } from "../../../src/jobs/page-engine/gate.ts";
import { test } from "../../helpers/deadline.ts";
import { scratch } from "../../media/fixtures.ts";

const tmp = scratch("fv-page-gate-");
after(tmp.cleanup);

/** What the gate answers to a browser that asks for `url`. */
const asked = (port: number, url: string) =>
  new Promise<{ status: number | undefined; text: string }>((done, no) => {
    get({ port, host: "127.0.0.1", path: url }, (response) => {
      let text = "";
      response.setEncoding("utf8").on("data", (more) => {
        text += more;
      });
      response.on("end", () => done({ status: response.statusCode, text }));
    }).on("error", no);
  });

test("the gate opens before the copy is made, and gives its files once they are there", async () => {
  const root = join(tmp.dir, "project");
  const denied: Denied[] = [];
  const gate = await pageGate(root, (what) => denied.push(what));
  try {
    const page = `${HOME}index.html`;
    assert.equal((await asked(gate.port, page)).status, 404);
    mkdirSync(root);
    writeFileSync(join(root, "index.html"), "here");
    assert.deepEqual(await asked(gate.port, page), { status: 200, text: "here" });
    assert.deepEqual(denied, [{ missing: "index.html" }]);
  } finally {
    gate.close();
  }
});

test("the stage is given to a browser that films, and to no other", async () => {
  const root = join(tmp.dir, "other");
  mkdirSync(root);
  for (const [stage, status] of [
    ["<p>stage", 200],
    [undefined, 404],
  ] as const) {
    const gate = await pageGate(root, () => {}, stage);
    try {
      assert.equal((await asked(gate.port, HOME + STAGE_PAGE)).status, status);
    } finally {
      gate.close();
    }
  }
});
