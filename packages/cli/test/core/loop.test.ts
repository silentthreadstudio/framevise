/**
 * The framevise binary driving the toy graph through a real engine process, autostarted on the
 * runtime running the suite: JSON on stdout and the stable exit codes.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe } from "node:test";
import { connect, EngineError, enginePaths } from "@framevise/engine/client";
import type { Note } from "@framevise/spec";
import { relay } from "../relay.ts";
import { test } from "../spawning.ts";
import { framevise, SLUG, withRig } from "./helpers.ts";

const RESEARCH = `${SLUG}.research`;

/** The engine's journal, reached by its path in a child process: never imported. */
const JOURNAL = join(import.meta.dirname, "..", "..", "..", "engine", "src", "journal", "index.ts");

/** Journals `note` for the toy film; only before an engine holds the journal. */
function journalNote(home: string, note: Note): void {
  execFileSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `const j = (await import(process.env.JOURNAL)).openJournal(process.env.JOURNAL_FILE);
       j.appendNote(process.env.FILM, JSON.parse(process.env.NOTE));
       j.close();`,
    ],
    {
      env: {
        ...process.env,
        JOURNAL,
        JOURNAL_FILE: enginePaths(home).journal,
        FILM: SLUG,
        NOTE: JSON.stringify(note),
      },
    },
  );
}

describe("framevise loop", () => {
  test("next, submit, gate open, decide and wait return JSON through a real engine", () =>
    withRig(async ({ home, film }) => {
      // From a folder inside the film, so the film is found by walking up to film.json.
      const inside = join(film, "research");
      mkdirSync(inside, { recursive: true });
      const run = (...args: string[]) => framevise([...args, "--json"], inside, home);

      const next = await run("next");
      assert.equal(next.code, 0, next.stdout);
      assert.equal(next.stdout.trim().split("\n").length, 1, "one JSON line");
      // The rules' wording is the engine's to test; here, that they arrive with the step.
      const { brief, ...step } = next.json as { brief: string[] };
      assert.ok(brief.length > 0 && brief.every((line) => typeof line === "string" && line));
      assert.deepEqual(step, {
        step: "research",
        stage: "research",
        agent: "researcher",
        skill: "research",
        refs: [],
        inputs: [],
        expects: ["research/subject.md"],
        allowedJobs: ["fetch"],
      });

      const submit = await run("submit", "research");
      assert.equal(submit.code, 0, submit.stdout);
      assert.deepEqual(submit.json, { ok: true, gate: "research" });

      const open = await run("gate", "open", "research");
      assert.equal(open.code, 0, open.stdout);
      const opened = open.json as { gate_id: string; url: string; status: string };
      assert.equal(opened.gate_id, RESEARCH);
      assert.equal(opened.status, "pending");
      assert.match(opened.url, /^http:\/\/127\.0\.0\.1:\d+\/gate\/toy\.research\?token=/);

      const decide = await run(
        "gate",
        "decide",
        RESEARCH,
        "approve",
        "--note",
        "keep the cold open",
      );
      assert.equal(decide.code, 0, decide.stdout);
      assert.equal((decide.json as { status: string }).status, "decided");

      const wait = await run("gate", "wait", RESEARCH);
      assert.equal(wait.code, 0, wait.stdout);
      const decided = wait.json as {
        status: string;
        decision: { verdict: string; note?: string; at: string; options?: unknown };
        notes: unknown[];
      };
      assert.equal(decided.status, "decided");
      assert.equal(decided.decision.verdict, "approve");
      assert.equal(decided.decision.note, "keep the cold open");
      assert.equal(decided.decision.options, undefined, "a submit without --option offers none");
      assert.deepEqual(decided.notes, []);

      const after = await run("next");
      assert.equal((after.json as { step: string }).step, "concept");

      const status = await run("status");
      assert.equal(status.code, 0, status.stdout);
      const state = status.json as { film: string; stage: string; gates: { status: string }[] };
      assert.equal(state.film, SLUG);
      assert.equal(state.stage, "concept");
      assert.deepEqual(
        state.gates.map((g) => g.status),
        ["decided"],
      );
    }));

  test("a wait holding on a pending gate is woken by decide and returns the notes", () =>
    withRig(async ({ home, film }) => {
      const note: Note = {
        id: "n1",
        kind: "frame",
        where: { time: 1.5 },
        text: "tighten the hook",
        state: "open",
      };
      journalNote(home, note);
      const run = (...args: string[]) => framevise([...args, "--json"], film, home);
      assert.equal((await run("submit", "research")).code, 0);
      assert.equal((await run("gate", "open", "research")).code, 0);

      const between = await relay(home);
      let answered = false;
      let waiting: ReturnType<typeof run>;
      try {
        waiting = run("gate", "wait", RESEARCH).finally(() => {
          answered = true;
        });
        await between.held(waiting);
        // Held, and still held a second on: the engine does not give up on it early. Nothing comes
        // later to wait for, and a slow machine can only make this pass.
        await new Promise((resolve) => setTimeout(resolve, 1_000));
        assert.equal(answered, false, "the wait holds while the gate is pending");
      } finally {
        between.remove(); // a held wait stays connected
      }

      const decide = await run("gate", "decide", RESEARCH, "changes", "--note", "redo the hook");
      assert.equal(decide.code, 0, decide.stdout);
      const wait = await waiting;
      assert.equal(wait.code, 0, wait.stdout);
      assert.equal(wait.stdout.trim().split("\n").length, 1, "one JSON line");
      // Woken by the decision: a wait that ran to its end would say "pending".
      const decided = wait.json as {
        status: string;
        decision: { verdict: string; note?: string };
        notes: Note[];
      };
      assert.equal(decided.status, "decided");
      assert.equal(decided.decision.verdict, "changes");
      assert.equal(decided.decision.note, "redo the hook");
      assert.deepEqual(decided.notes, [note]);
    }));

  test("submit --option offers options and decide --pick records one, refusing another", () =>
    withRig(async ({ home, film }) => {
      const run = (...args: string[]) => framevise([...args, "--json"], film, home);
      const options = [
        { id: "a", line: "open on the empty station" },
        { id: "b", line: "open on the storm = no music" },
      ];
      const submit = await run(
        "submit",
        "research",
        "--option",
        "a=open on the empty station",
        "--option",
        "b=open on the storm = no music",
      );
      assert.equal(submit.code, 0, submit.stdout);
      assert.deepEqual(submit.json, { ok: true, gate: "research" });
      assert.equal((await run("gate", "open", "research")).code, 0);

      const unknown = await run("gate", "decide", RESEARCH, "approve", "--pick", "c");
      assert.equal(unknown.code, 4, unknown.stdout);
      assert.equal((unknown.json as { error: string }).error, "validation");

      const decide = await run("gate", "decide", RESEARCH, "approve", "--pick", "b");
      assert.equal(decide.code, 0, decide.stdout);
      const { decision } = decide.json as { decision: { options: unknown; pick: string } };
      assert.deepEqual(decision.options, options);
      assert.equal(decision.pick, "b");
    }));

  test("submit refuses a repeated --option id or a bad one with exit 4, and offers nothing", () =>
    withRig(async ({ home, film }) => {
      const run = (...args: string[]) => framevise([...args, "--json"], film, home);
      for (const given of [
        ["a=keep the rain", "a=cut the rain"],
        ["Bad=keep the rain"],
        ["=keep the rain"],
        ["a="],
      ]) {
        const refused = await run("submit", "research", ...given.flatMap((o) => ["--option", o]));
        assert.equal(refused.code, 4, `${given}: ${refused.stdout}`);
        assert.equal((refused.json as { error: string }).error, "validation");
      }
      assert.equal((await run("submit", "research")).code, 0);
      assert.equal((await run("gate", "open", "research")).code, 0);
      const decide = await run("gate", "decide", RESEARCH, "approve");
      const { decision } = decide.json as { decision: { options?: unknown } };
      assert.equal(decision.options, undefined, "no refused submission's options were kept");
    }));

  test("bad options over the API and bad picks are refused; a pick with changes is kept", () =>
    withRig(async ({ home, film }) => {
      const run = (...args: string[]) => framevise([...args, "--json"], film, home);
      const client = await connect({ home });
      for (const options of [
        [{ id: "a", line: "two\nlines" }],
        [{ id: "a", line: "one\u2028two" }],
        [{ id: "Bad", line: "x" }],
        [],
        [
          { id: "a", line: "x" },
          { id: "a", line: "y" },
        ],
      ]) {
        await assert.rejects(
          client.submit({ film, step: "research", options }),
          (e) => e instanceof EngineError && e.body.error === "validation",
          JSON.stringify(options),
        );
      }
      const options = [
        { id: "a", line: "keep the rain" },
        { id: "b", line: "cut the rain" },
      ];
      await client.submit({ film, step: "research", options });
      assert.equal((await run("gate", "open", "research")).code, 0);

      const control = await run("gate", "decide", RESEARCH, "approve", "--pick", "a\u202e");
      assert.equal(control.code, 2, control.stdout);
      assert.ok(!control.stdout.includes("\u202e"), "never prints the control");
      for (const pick of ["B b", ""]) {
        const refused = await run("gate", "decide", RESEARCH, "approve", "--pick", pick);
        assert.equal(refused.code, 4, refused.stdout);
      }

      const changes = await run(
        "gate",
        "decide",
        RESEARCH,
        "changes",
        "--pick",
        "b",
        "--note",
        "closer",
      );
      assert.equal(changes.code, 0, changes.stdout);
      const file = JSON.parse(readFileSync(join(film, "decisions", "research.json"), "utf8"));
      assert.equal(file.decisions.length, 1);
      assert.deepEqual(file.decisions[0].options, options);
      assert.equal(file.decisions[0].pick, "b");
      assert.equal((await run("status")).code, 0);
    }));

  test("a pending gate waits up to --max and answers pending", () =>
    withRig(async ({ root, home, film }) => {
      const run = (...args: string[]) => framevise([...args, "--film", film, "--json"], root, home);
      await run("submit", "research");
      await run("gate", "open", "research");
      const wait = await framevise(["gate", "wait", RESEARCH, "--max", "1", "--json"], root, home);
      assert.equal(wait.code, 0, wait.stdout);
      assert.equal((wait.json as { status: string }).status, "pending");
    }));

  test("out-of-order work exits 3 with the engine's refusal as JSON", () =>
    withRig(async ({ home, film }) => {
      const submit = await framevise(["submit", "concept", "--json"], film, home);
      assert.equal(submit.code, 3, submit.stdout);
      const refusal = submit.json as { error: string; hint?: string };
      assert.equal(refusal.error, "out_of_order");
      assert.match(refusal.hint ?? "", /framevise/);
    }));

  test("a gate of no registered film exits 2", () =>
    withRig(async ({ home, film }) => {
      const wait = await framevise(["gate", "wait", "other.research", "--json"], film, home);
      assert.equal(wait.code, 2, wait.stdout);
      assert.equal((wait.json as { error: string }).error, "not_found");
    }));
});

describe("framevise usage", () => {
  const usage = [
    ["an unknown command", ["frobnicate"]],
    ["an unknown flag and no command", ["--fast"]],
    ["an unknown gate subcommand", ["gate", "close", "x"]],
    ["submit without a step", ["submit"]],
    ["an --option with no =", ["submit", "research", "--option", "a"]],
    ["an --option line with an escape", ["submit", "research", "--option", "a=x\u001b[2Jy"]],
    ["next with a positional", ["next", "research"]],
    ["status with a positional", ["status", "research"]],
    ["an unknown flag", ["next", "--fast"]],
    ["a verdict that is not approve or changes", ["gate", "decide", RESEARCH, "maybe"]],
    ["a --max that is not whole seconds", ["gate", "wait", RESEARCH, "--max", "0.5"]],
    ["an empty --film", ["next", "--film="]],
    ["a --film with a newline and an escape", ["next", "--film", "/tmp/a\nb\u001b[31m"]],
    ["a --film= with a carriage return and a bell", ["status", "--film=x\r\u0007"]],
    ["a step with a newline", ["submit", "re\nsearch"]],
    ["a stage with an escape", ["gate", "open", "research\u001b[2J"]],
    ["a gate id with a C0 control", ["gate", "wait", `${RESEARCH}\u0001`, "--max", "1"]],
    ["a note with an escape", ["gate", "decide", RESEARCH, "approve", "--note", "x\u001b[2Jy"]],
    ["a role with a newline", ["next", "--role", "a\nb"]],
    ["a step with DEL", ["submit", "research\u007f"]],
    ["a step with a C1 control", ["submit", "research\u009b"]],
  ] as const;

  for (const [what, args] of usage) {
    test(`${what} exits 2 and starts no engine`, () =>
      withRig(async ({ home, film }) => {
        const run = await framevise([...args, "--json"], film, home);
        assert.equal(run.code, 2, run.stdout);
        assert.equal((run.json as { error: string }).error, "usage");
        assert.equal(existsSync(enginePaths(home).lock), false);
      }));
  }

  // The bidi embeddings, overrides and isolates, the zero width space and the line separators.
  const invisible = [
    0x202a, 0x202b, 0x202c, 0x202d, 0x202e, 0x2066, 0x2067, 0x2068, 0x2069, 0x200b, 0x2028, 0x2029,
  ];
  for (const code of invisible) {
    const hex = code.toString(16);
    test(`a note with U+${hex.toUpperCase()} exits 2, starts no engine and never prints it`, () =>
      withRig(async ({ home, film }) => {
        const note = `ok${String.fromCodePoint(code)}txt.exe`;
        const run = await framevise(
          ["gate", "decide", RESEARCH, "approve", "--note", note, "--json"],
          film,
          home,
        );
        assert.equal(run.code, 2, run.stdout);
        const refusal = run.json as { error: string; message: string };
        assert.equal(refusal.error, "usage");
        assert.ok(!run.stdout.includes(String.fromCodePoint(code)), "the character is escaped");
        assert.ok(refusal.message.includes(`"ok\\u${hex}txt.exe"`), refusal.message);
        assert.equal(existsSync(enginePaths(home).lock), false);
      }));
  }

  const echoed = [
    ["an unknown command", ["ne\u202ext"], "ne\\u202ext"],
    ["an unknown option", ["next", "--fi\u202elm"], "--fi\\u202elm"],
  ] as const;
  for (const [what, args, shown] of echoed) {
    test(`${what} holding U+202E exits 2 and never prints it`, () =>
      withRig(async ({ home, film }) => {
        const run = await framevise([...args, "--json"], film, home);
        assert.equal(run.code, 2, run.stdout);
        assert.ok(!run.stdout.includes("\u202e"), "the character is escaped");
        assert.ok((run.json as { message: string }).message.includes(shown), run.stdout);
      }));
  }

  test("a film folder found from the current folder with U+202E in its path exits 2", () =>
    withRig(async ({ root, home }) => {
      const film = join(root, "films", "cut\u202eneg");
      mkdirSync(film, { recursive: true });
      writeFileSync(join(film, "film.json"), "{}");
      const run = await framevise(["next", "--json"], film, home);
      assert.equal(run.code, 2, run.stdout);
      assert.match((run.json as { message: string }).message, /cut\\u202eneg/);
      assert.ok(!run.stdout.includes("\u202e"), "the character is escaped");
      assert.equal(existsSync(enginePaths(home).lock), false);
    }));

  test("a --film resolved against a current folder holding a newline exits 2", () =>
    withRig(async ({ root, home }) => {
      const cwd = join(root, "a\nb");
      mkdirSync(join(cwd, "film"), { recursive: true });
      const run = await framevise(["status", "--film", "film", "--json"], cwd, home);
      assert.equal(run.code, 2, run.stdout);
      assert.equal((run.json as { error: string }).error, "usage");
      assert.equal(existsSync(enginePaths(home).lock), false);
    }));

  test("a current folder holding U+202E below a clean film folder still finds the film", () =>
    withRig(async ({ home, film }) => {
      const inside = join(film, "x\u202ey");
      mkdirSync(inside);
      const run = await framevise(["next", "--json"], inside, home);
      assert.equal(run.code, 0, run.stdout);
      assert.equal((run.json as { step: string }).step, "research");
    }));

  test("a --film folder with no film.json exits 2 and starts no engine", () =>
    withRig(async ({ root, home }) => {
      const run = await framevise(["status", "--film", root, "--json"], root, home);
      assert.equal(run.code, 2, run.stdout);
      assert.match((run.json as { message: string }).message, /no film\.json/);
      assert.equal(existsSync(enginePaths(home).lock), false);
    }));

  test("a folder with no film.json above it exits 2", () =>
    withRig(async ({ root, home }) => {
      const run = await framevise(["next", "--json"], root, home);
      assert.equal(run.code, 2, run.stdout);
      assert.match((run.json as { message: string }).message, /--film/);
    }));

  test("an engine socket path over macOS's limit exits 5 and says so", () =>
    withRig(async ({ root, film }) => {
      const long = join(root, "h".repeat(120));
      const run = await framevise(["next", "--json"], film, long);
      assert.equal(run.code, 5, run.stdout);
      assert.match((run.json as { message: string }).message, /FRAMEVISE_HOME/);
      assert.equal(existsSync(long), false, "nothing was started there");
    }));

  test("without --json the same JSON is printed indented", () =>
    withRig(async ({ home, film }) => {
      const run = await framevise(["submit"], film, home);
      assert.equal(run.code, 2);
      assert.ok(run.stdout.trim().split("\n").length > 1);
      assert.equal((run.json as { error: string }).error, "usage");
    }));
});
