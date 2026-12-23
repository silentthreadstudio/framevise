/** A note handed back by the agent: from open to ready, and no further. */
import assert from "node:assert/strict";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe } from "node:test";
import { type Note, SAY_MAX } from "@framevise/spec";
import { runtimeListen as listen } from "../../src/api/transport/index.ts";
import { send } from "../../src/client/http.ts";
import { clientOn, type EngineClient, EngineError } from "../../src/client/index.ts";
import { enginePaths } from "../../src/client/paths.ts";
import { openJournal } from "../../src/journal/index.ts";
import { test } from "../helpers/spawning.ts";
import { type Home, reach, SLUG, withHome } from "./helpers.ts";

const note = (id: string, state: Note["state"] = "open"): Note => ({
  id,
  kind: "text",
  where: {},
  text: "slower",
  state,
});

/** A client of an engine on a journal already holding `notes`, as the room would have left them. */
async function withNotes(
  notes: Note[],
  fn: (client: EngineClient, h: Home) => Promise<void>,
): Promise<void> {
  await withHome(async (h) => {
    // Written before any engine starts: one process holds the journal.
    const journal = openJournal(enginePaths(h.home).journal);
    for (const one of notes) journal.appendNote(SLUG, one);
    journal.close();
    writeFileSync(join(h.film, "fixed.html"), "fixed");
    await fn(await reach({ home: h.home }), h);
  });
}

async function refusal(promise: Promise<unknown>): Promise<EngineError> {
  const e = await promise.then(
    () => assert.fail("it was not refused"),
    (error: unknown) => error,
  );
  assert.ok(e instanceof EngineError, String(e));
  return e;
}

describe("note/ready", () => {
  test("moves an open note to ready with the fix and the line, once", () =>
    withNotes([note("n-1")], async (client, { film }) => {
      const request = { film, note_id: "n-1", fix: "fixed.html", say: "Slowed the fall." };
      const ready = await client.noteReady(request);
      assert.deepEqual(ready, {
        ...note("n-1", "ready"),
        fix: "fixed.html",
        reply: "Slowed the fall.",
      });
      assert.deepEqual((await client.status({ film })).notes, [ready]);
      assert.deepEqual(await client.noteReady(request), ready);
      const other = await refusal(client.noteReady({ ...request, say: "Another." }));
      assert.equal(other.body.error, "out_of_order");
    }));

  test("refuses a closed note, an unknown one and a fix that is no file of the film", () =>
    withNotes([note("n-1", "closed"), note("n-2")], async (client, { film }) => {
      const ready = (note_id: string, fix = "fixed.html") =>
        refusal(client.noteReady({ film, note_id, fix, say: "done" }));
      assert.equal((await ready("n-1")).body.error, "out_of_order");
      assert.equal((await ready("n-9")).body.error, "not_found");
      for (const fix of ["missing.html", "../outside", "/etc/hosts"]) {
        assert.equal((await ready("n-2", fix)).body.error, "validation", fix);
      }
      assert.deepEqual(
        (await client.status({ film })).notes.map((n) => n.state),
        ["closed", "open"],
      );
    }));

  test("takes a file as the fix, and a line no longer than its limit", () =>
    withNotes([note("n-1")], async (client, { film }) => {
      mkdirSync(join(film, "beats"));
      const ready = (fix: string, say = "done") =>
        client.noteReady({ film, note_id: "n-1", fix, say });
      for (const fix of ["beats", "beats/", "fixed.html/x"]) {
        assert.equal((await refusal(ready(fix))).body.error, "validation", fix);
      }
      const long = await refusal(ready("fixed.html", "w".repeat(SAY_MAX + 1)));
      assert.match(long.body.misses?.[0]?.message ?? "", /say: must be at most 500 characters/);
      assert.equal((await ready("fixed.html", "w".repeat(SAY_MAX))).state, "ready");
    }));

  test("refuses a fix that goes through a link", () =>
    withNotes([note("n-1")], async (client, { root, film }) => {
      writeFileSync(join(root, "outside.html"), "outside");
      symlinkSync(join(root, "outside.html"), join(film, "linked.html"));
      symlinkSync(root, join(film, "linked"));
      for (const fix of ["linked.html", "linked/outside.html"]) {
        const refused = await refusal(client.noteReady({ film, note_id: "n-1", fix, say: "done" }));
        assert.equal(refused.body.error, "validation", fix);
      }
      assert.equal((await client.status({ film })).notes[0]?.state, "open");
    }));

  test("has no route that closes a note", () =>
    withNotes([note("n-1", "ready")], async (client, { film }) => {
      const reply = await send(client.paths.socket, "POST", "/v0/note/close", {
        film,
        note_id: "n-1",
      });
      assert.equal(reply.status, 404);
    }));
});

describe("routes", () => {
  test("are only the table's own names", () =>
    withHome(async ({ home }) => {
      const client = await reach({ home });
      for (const name of ["constructor", "__proto__", "toString"]) {
        const reply = await send(client.paths.socket, "POST", `/v0/${name}`, {});
        assert.equal(reply.status, 404, name);
      }
    }));
});

describe("gate/link", () => {
  test("answers the app's link and the page for a named or a waiting gate", () =>
    withHome(async ({ home, film }) => {
      const client = await reach({ home });
      const none = await refusal(client.gateLink({ film }));
      assert.equal(none.body.error, "out_of_order");

      await client.submit({ film, step: "research" });
      const opened = await client.gateOpen({ film, stage: "research" });
      assert.equal(opened.link, `framevise://gate/${SLUG}.research`);

      const { status, ...places } = opened;
      assert.deepEqual(await client.gateLink({ film }), places);
      assert.deepEqual(await client.gateLink({ gate_id: opened.gate_id }), places);
      const unknown = await refusal(client.gateLink({ gate_id: `${SLUG}.concept` }));
      assert.equal(unknown.body.error, "not_found");
    }));

  test("takes a film's waiting gate, never one already decided", () =>
    withHome(async ({ home, film }) => {
      const client = await reach({ home });
      await client.submit({ film, step: "research" });
      const { gate_id } = await client.gateOpen({ film, stage: "research" });
      await client.gateDecide({ gate_id, verdict: "approve" });
      assert.equal((await refusal(client.gateLink({ film }))).body.error, "out_of_order");
      // By name it is still read: the page shows what was decided.
      assert.equal((await client.gateLink({ gate_id })).gate_id, gate_id);

      await client.submit({ film, step: "concept" });
      await client.gateOpen({ film, stage: "concept" });
      assert.equal((await client.gateLink({ film })).gate_id, `${SLUG}.concept`);
    }));
});

describe("an engine still running from before", () => {
  test("is named, with what to do, instead of having its answers refused", () =>
    withHome(async ({ root, film }) => {
      const socket = join(root, "old.sock");
      const old = await listen({ unix: socket, maxBody: 1024 }, async (request) => {
        const path = new URL(request.url).pathname;
        if (path === "/v0/info") return Response.json({ protocol: 0, version: "0.0.0", pid: 4242 });
        if (path === "/v0/gate/open") {
          return Response.json({ gate_id: `${SLUG}.research`, url: "u", status: "pending" });
        }
        return Response.json(
          { error: "not_found", message: `no route POST ${path}` },
          { status: 404 },
        );
      });
      try {
        const client = clientOn({ ...enginePaths(join(root, "home")), socket });
        const say = new RegExp(
          "older than this framevise.*First run framevise status in each film .* no job is queued " +
            "or running.*then stop it with kill 4242 and run the command again",
        );
        await assert.rejects(client.gateOpen({ film, stage: "research" }), say);
        await assert.rejects(client.gateLink({ film }), say);
        await assert.rejects(client.noteReady({ film, note_id: "n", fix: "f", say: "s" }), say);
      } finally {
        await old.stop();
      }
    }));
});
