/** The table of Explore: a saved find is there at once, keeps its place, and a like reaches the team. */
import assert from "node:assert/strict";
import { rmSync, utimesSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { RoomFilmsResponse, RoomFind, RoomTable, RoomWork } from "@framevise/spec";
import type { ServeOptions } from "../../src/api/index.ts";
import { broughtBy, questionsIn, readFind } from "../../src/steps/finds.ts";
import { askable, isAside, isPublic, isSign, pictureIn } from "../../src/steps/preview.ts";
import { png, rig } from "./rig.ts";

type Rig = Awaited<ReturnType<typeof rig>>;

const exploring = async (work: (r: Rig) => Promise<void>, options?: ServeOptions) => {
  const r = await rig("lio", options);
  try {
    await r.begin();
    await r.through("intent");
    await r.host.opened("fv-explore");
    await work(r);
  } finally {
    await r.close();
  }
};
/** Saves a find, `at` seconds after the first one. */
const save = (r: Rig, id: string, at: number, find: Record<string, unknown>) => {
  r.put(`finds/${id}.json`, JSON.stringify(find));
  utimesSync(join(r.dir, `finds/${id}.json`), 1_800_000_000 + at, 1_800_000_000 + at);
};
const tableOf = async (r: Rig) => (await r.app("films/lio")).body.table as RoomTable | undefined;
const nowOf = async (r: Rig) => (await r.host.said("Go on")).say ?? "";
const ids = (table: RoomTable | undefined) => table?.finds.map((f) => f.id);
const press = (r: Rig, find: string, mark: string) =>
  r.app("notes", { film: "lio", text: mark, at: { step: "explore", find, mark } });

test("a saved find is on the table without a show, and keeps its place there", () =>
  exploring(async (r) => {
    assert.equal(await tableOf(r), undefined);
    r.put("explore.md", "# We look for: how rain stops\n\nWords.");
    r.put("research/kettle.png", png());
    save(r, "kettle", 2, { kind: "inspiration", title: "Steam", file: "research/kettle.png" });
    save(r, "ten", 1, { kind: "fact", title: "10%", line: "of days are dry" });
    const table = await tableOf(r);
    assert.equal(table?.look, "How rain stops");
    assert.deepEqual(ids(table), ["ten", "kettle"]);
    assert.deepEqual(table?.finds[1]?.media, [{ path: "research/kettle.png", w: 16, h: 9 }]);

    // Written again and one more: nobody loses his place, nor the size he came with.
    save(r, "ten", 9, { kind: "fact", title: "12%", line: "of days are dry" });
    save(r, "song", 0, { kind: "music", title: "Slow", url: "https://a.b/c" });
    const later = await tableOf(r);
    assert.deepEqual(ids(later), ["ten", "kettle", "song"]);
    assert.equal(later?.finds[0]?.find.title, "12%");
    assert.deepEqual(
      [later?.finds[2]?.find.kind, later?.finds[2]?.find.source],
      ["song", "https://a.b/c"],
    );
    assert.deepEqual(later?.finds[1]?.first, { kind: "inspiration", files: 1, w: 16, h: 9 });
    rmSync(join(r.dir, "finds/ten.json"));
    assert.deepEqual(
      (await tableOf(r))?.finds.map((f) => Boolean(f.gone)),
      [true, false, false],
    );
  }));

test("a like reaches the Director once, and what grew from it says so", () =>
  exploring(async (r) => {
    save(r, "kettle", 1, { kind: "inspiration", title: "Steam" });
    save(r, "broken", 2, { kind: "film", title: "A film", failed: "The site refused us." });
    await tableOf(r);
    assert.equal((await press(r, "nobody", "like")).status, 422);
    // Pressed twice and taken back: only what stands is told.
    for (const mark of ["no", "none", "like"]) await press(r, "kettle", mark);
    await press(r, "broken", "again");
    const marked = (await tableOf(r))?.finds.map((f) => f.mark);
    assert.deepEqual(marked, ["like", "again"]);

    const used = { kind: "used" as const, session: "s1", who: "main" as const, cwd: r.folder };
    const { say = "", notes = [] } = await r.client.host({ ...used, reads: true });
    assert.match(say, /The user likes kettle \(Steam\)\..*"from": "kettle"/);
    assert.match(say, /another try at broken/);
    assert.doesNotMatch(say, /says no|took back/);
    assert.equal(notes.length, 4);
    await r.client.host({ ...used, kind: "handed", notes });
    assert.deepEqual(await r.client.host({ ...used, reads: true }), {});

    // The animator tries it because of the like; what it brings names the like.
    const prompt = "Video: lio\nBrings: test from kettle\nOpen: fv-trial\nTry it.";
    await r.host.may("Agent", { subagent_type: "fv-animator", description: "Tries it", prompt });
    const work = (await r.app("films/lio")).body.work as RoomWork;
    assert.deepEqual([work.helpers[0]?.brings, work.helpers[0]?.from], ["test", "kettle"]);
  }));

test("a find that cannot be read is refused as it is written, or told with the next step", () =>
  exploring(async (r) => {
    const helper = { who: "helper", agent: "fv-scout" };
    const write = (content: string) =>
      r.host.may("Write", { file_path: join(r.dir, "finds/a.json"), content }, helper);
    const refused = await write('{ "title": "No kind" }');
    assert.match(refused, /was not saved: "kind" is missing.*For example: \{ "kind"/);
    const beside = { file_path: join(r.folder, "finds/a.json"), content: "{}" };
    const where = await r.host.may("Write", beside, helper);
    assert.ok(where.endsWith(`in its own folder: ${join(r.dir, "finds/a.json")}`), where);
    assert.equal(await write('{ "kind": "song", "title": "Slow" }'), "");
    save(r, "a", 1, { kind: "song", title: "Slow", file: "material/slow.mp3", from: "b" });
    await tableOf(r);
    const { lines } = (await r.client.next({ film: r.dir })) as { lines: string[] };
    assert.match(lines.join("\n"), /finds\/a\.json: material\/slow\.mp3 is not there/);
    assert.match(lines.join("\n"), /from "b", and there is no such find/);
  }));

test("a direction names the finds it came from, and only those there are", () =>
  exploring(async (r) => {
    save(r, "kettle", 1, { kind: "inspiration", title: "Steam" });
    const way = (id: string, from: string[]) => ({ id, title: id, line: "One.", from });
    const answers = [{ ...way("a", ["kettle"]), suggested: true }, way("b", ["kettel"])];
    await assert.rejects(r.show("explore", { answers }), /has to be corrected|no find/);
    const { shown } = await r.show("explore", {
      answers: [answers[0], way("b", ["kettle"])],
    });
    assert.deepEqual(shown.sheet.answers?.[0]?.from, ["kettle"]);
    // Pressed while Explore waits, it goes with the answer.
    await press(r, "kettle", "like");
    const { body } = await r.decide("explore", { verdict: "approve", pick: "a" });
    assert.equal((body as { error?: string }).error, undefined);
    const { answer } = (await r.client.stepWait({ film: r.dir })) as unknown as {
      answer: { lines: string[] };
    };
    assert.match(answer.lines.join("\n"), /The user likes kettle/);
    const kept = (await tableOf(r))?.finds as RoomFind[];
    assert.equal(kept[0]?.mark, "like");
  }));

test("the film is called as the direction he took, where that one brings a name", () =>
  exploring(async (r) => {
    const way = (id: string, more = {}) => ({ id, title: `Way ${id}`, line: "One.", ...more });
    await r.show("explore", { answers: [way("a", { name: "Picozul" }), way("b")] });
    const title = async () =>
      ((await r.app("films")).body as unknown as RoomFilmsResponse).films[0];
    assert.equal((await title())?.title, "Lío");
    await r.decide("explore", { verdict: "changes", pick: "a", note: "Warmer." });
    assert.equal((await title())?.title, "Lío", "only with his yes");
    const answers = [way("a", { name: "Picozul" }), way("b")];
    await r.show("explore", { answers, came: await r.came() });
    await r.decide("explore", { verdict: "approve", pick: "a" });
    assert.equal((await title())?.title, "Picozul");
    const said = await r.client.stepWait({ film: r.dir });
    assert.ok(said.status === "answered");
    assert.ok(said.answer.lines.includes("The film is called Picozul from now on."));
  }));

test("a find carries the question it answers, and the page of Explore the answer so far", () =>
  exploring(async (r) => {
    save(r, "picozul", 1, { kind: "fact", title: "Picozul", question: "which new name" });
    save(r, "beads", 2, { kind: "test", title: "Beads", question: "Does it move well?" });
    save(r, "old", 3, { kind: "fact", title: "10%" });
    assert.deepEqual((await tableOf(r))?.questions?.[1], {
      question: "Does it move well?",
      finds: ["beads"],
    });
    r.put(
      "explore.md",
      "# A new name\n\n## What do films like ours do?\n\n## **Which new name?**\n\nThree look free. Two are taken.\n\nMore.\n\n## The directions\n\nTwo.",
    );
    const table = await tableOf(r);
    assert.deepEqual(table?.questions, [
      { question: "What do films like ours do?", finds: [] },
      {
        question: "Which new name?",
        answer: "Three look free. Two are taken.",
        finds: ["picozul"],
      },
      { question: "Does it move well?", finds: ["beads"] },
    ]);
    assert.deepEqual(
      ids(table),
      ["picozul", "beads", "old"],
      "one without a question is there too",
    );
    rmSync(join(r.dir, "finds/beads.json"));
    assert.equal((await tableOf(r))?.questions?.length, 2);
  }));

test("an answer is whole up to 240 letters, and a longer one is told and not cut in silence", () => {
  const whole = "Three look free and two are taken. ".repeat(6).trim();
  const page = (answer: string) => `# A name\n\n## Which new name?\n\n${answer}\n`;
  assert.deepEqual(questionsIn(page(whole)), {
    asked: [{ question: "Which new name?", answer: whole }],
    faults: [],
  });
  const { asked, faults } = questionsIn(page(`${whole} ${whole}`));
  assert.ok((asked[0]?.answer?.length ?? 999) <= 240);
  assert.match(faults.join("\n"), /the answer to "Which new name\?" is cut .* at most 240/);
  return exploring(async (r) => {
    r.put("explore.md", page(`${whole} ${whole}`));
    await tableOf(r);
    const cut = /explore\.md: the answer to "Which new name\?" is cut/;
    const used = { kind: "used", session: "s1", who: "main", cwd: r.folder } as const;
    const next = async () => (await r.client.host(used)).say ?? "";
    assert.match(await next(), cut);
    assert.doesNotMatch(await next(), cut);
    assert.match(await nowOf(r), cut);
  });
});

test("a question is put to the user with its reason, and every other one stays the team's", () => {
  const page =
    "# A name\n\n## May your voice say so?\n\nFor the user: only you know that.\n\n## Which new name?\n\nThree look free.\n\n## May we show it?\n\nNot yet.\n- **For the user:**\n";
  const { asked, faults } = questionsIn(page);
  assert.deepEqual(asked, [
    { question: "May your voice say so?", forHim: true, why: "only you know that." },
    { question: "Which new name?", answer: "Three look free." },
    { question: "May we show it?", answer: "Not yet.", forHim: true },
  ]);
  assert.equal(faults.length, 1);
  assert.match(faults[0] ?? "", /"May we show it\?" is put to the user and does not say why/);
  return exploring(async (r) => {
    r.put("explore.md", page);
    assert.equal((await tableOf(r))?.questions?.[0]?.forHim, true);
    const now = await nowOf(r);
    assert.match(now, /- May your voice say so\? Why: only you know that\. Not answered yet\./);
    assert.doesNotMatch(now, /- Which new name/);
  });
});

test("what a helper brings is read from its brief, else guessed from its task", () => {
  assert.deepEqual(broughtBy("fv-scout", "x", "Video: a\nBrings: song, from ball\n"), {
    brings: "song",
    from: "ball",
  });
  assert.deepEqual(broughtBy("fv-scout", "Songs of rain", "Look."), { brings: "song" });
  assert.deepEqual(broughtBy("fv-animator", "Songs of rain", "Look."), { brings: "test" });
  assert.deepEqual(readFind('{"kind":"test","title":"a","colour":"red"}').faults.length, 1);
});

test("a find with a link gets the picture its page shows of itself, once, and only to look at", () => {
  const asked: string[] = [];
  const pictureOf = async (url: string) => {
    asked.push(url);
    if (url.endsWith("/none")) return undefined;
    const [w, h] = url.endsWith("/sign") ? [300, 300] : [320, 180];
    return { bytes: png(9, w, h), extension: ".png" };
  };
  return exploring(
    async (r) => {
      const film = { kind: "film", title: "Slow", source: "https://films.example/slow" };
      save(r, "slow", 1, film);
      save(r, "none", 2, { ...film, source: "https://films.example/none" });
      save(r, "shut", 3, { ...film, source: "https://films.example/shut", failed: "No." });
      save(r, "ten", 4, { kind: "fact", title: "10%", source: "https://facts.example/ten" });
      save(r, "sign", 5, { ...film, source: "https://films.example/sign" });
      await tableOf(r);
      while (!(await tableOf(r))?.finds[0]?.preview) await new Promise((ok) => setTimeout(ok, 20));
      const [slow, ...rest] = (await tableOf(r))?.finds ?? [];
      const path = "finds/only-to-look-at/slow.png";
      assert.deepEqual(slow?.preview, { path, w: 320, h: 180 });
      assert.deepEqual([slow?.media, slow?.first.files], [[], 0]);
      assert.deepEqual(
        rest.map((f) => f.preview),
        [undefined, undefined, undefined, undefined],
      );
      assert.deepEqual(
        asked.sort(),
        ["none", "sign", "slow"].map((page) => `https://films.example/${page}`),
      );
      // Written again it keeps its picture; of another page it gets another.
      save(r, "slow", 9, { ...film, title: "Slower" });
      assert.equal((await tableOf(r))?.finds[0]?.preview?.path, path);
      save(r, "slow", 10, { ...film, source: "https://films.example/other" });
      assert.equal((await tableOf(r))?.finds[0]?.preview, undefined);
      assert.equal(asked.length, 4);
    },
    { pictureOf },
  );
});

test("only public pages are asked, and the picture is the one the page names", () => {
  const open = ["8.8.8.8", "2606:4700::1111"];
  const shut = ["127.0.0.1", "10.0.0.8", "172.20.1.1", "192.168.1.1", "169.254.169.254"];
  const shut6 = [
    "::1",
    "::ffff:127.0.0.1",
    "fe80::1",
    "fd00::1",
    "64:ff9b::a00:1",
    "2002:7f00:1::",
  ];
  assert.deepEqual([...open, ...shut, ...shut6].filter(isPublic), open);
  for (const no of ["https://2130706433/", "https://[::1]/", "https://a.b:8443/", "ftp://a.b/"]) {
    assert.equal(askable(no), undefined, no);
  }
  assert.equal(askable("https://name:word@a.b/"), undefined);
  const page = (tag: string) => pictureIn(`<head><title>x</title>${tag}</head>`, "https://a.b/c/d");
  assert.equal(
    page('<meta content="../e.jpg?x=1&amp;amp;y=2" property="og:image">'),
    "https://a.b/e.jpg?x=1&y=2",
  );
  assert.equal(page("<meta name=twitter:image content=http://c.d/e.png />"), "https://c.d/e.png");
  assert.equal(page('<meta property="og:image" content="https://127.0.0.1/e.png">'), undefined);
  assert.equal(page('<meta property="og:title" content="og:image">'), undefined);
});

test("the sign of a site is no picture of its page, nor is what its consent page shows", () => {
  const signs = [
    "https://a.b/resize/w1200/https%3A%2F%2Fc.d%2Fimages%2Fsite_default_logo-1200x1200.png",
    "https://a.b/static/default.AB.logo.dark.jpg",
    "https://a.b/apple-touch-icon.png?v=2",
  ];
  const pictures = [
    "https://a.b/vi/x1/maxresdefault.jpg",
    "https://a.b/logos/a-night-at-the-press.jpg",
    "https://a.b/iconic-lamps.jpg",
  ];
  assert.deepEqual([...signs, ...pictures].filter(isSign), signs);
  const asked = new URL("https://www.a.b/films/slow");
  const aside = (to: string) => isAside(asked, new URL(to));
  assert.ok(aside("https://consent.a.b/m?continue=x"));
  assert.ok(aside("https://www.c.d/sorry/index"));
  assert.ok(aside("https://www.a.b/"));
  assert.ok(!aside("https://www.a.b/films/slow-2"));
  assert.ok(!isAside(new URL("https://a.b/"), new URL("https://www.a.b/")));
});

test("what he would have to read is refused as it is written, and else goes into the text", () => {
  const long = "Real dough filmed from inside a basket that was cut in half, with a clear panel.";
  const {
    find,
    faults,
    long: tooLong,
  } = readFind(JSON.stringify({ kind: "film", title: long, line: long, text: "More." }));
  assert.equal(tooLong, true);
  assert.equal(faults.length, 2);
  assert.equal(find?.title, "Real dough filmed from inside a basket…");
  assert.ok((find?.line?.length ?? 99) <= 61);
  assert.equal(find?.text, `More.\n\n${long}\n\n${long}`);
  return exploring(async (r) => {
    const content = JSON.stringify({ kind: "film", title: long });
    const said = await r.host.may("Write", { file_path: join(r.dir, "finds/a.json"), content });
    assert.match(said, /not saved: "title" is read in a second.*For example/);
  });
});

test("a helper says which question it works on, from its brief or the find it goes on from", () =>
  exploring(async (r) => {
    r.put("explore.md", "# A new name\n\n## Which new name?\n\n## Does it move well?\n");
    save(r, "beads", 2, { kind: "test", title: "Beads", question: "does it move well?" });
    await tableOf(r);
    const call = async (description: string, lines: string) => {
      const prompt = `Video: lio\n${lines}\nOpen: fv-trial\nGo.`;
      await r.host.may("Agent", { subagent_type: "fv-animator", description, prompt });
    };
    await call("Names", "Brings: fact\nQuestion: which new name");
    await call("Tries more", "Brings: test from beads");
    await call("Something", "Brings: test");
    const work = (await r.app("films/lio")).body.work as RoomWork;
    assert.deepEqual(
      work.helpers.map((h) => [h.task, h.question]),
      [
        ["Something", undefined],
        ["Tries more", "Does it move well?"],
        ["Names", "Which new name?"],
      ],
    );
  }));

test("the line Answers of a brief says the question, over other words in it", () =>
  exploring(async (r) => {
    r.put("explore.md", "# A new name\n\n## Which new name?\n\n## Does it move well?\n");
    await tableOf(r);
    const call = async (description: string, line: string) => {
      const prompt = `Video: lio\nBrings: test\nWe know which new name it is.\n${line}\nOpen: fv-trial`;
      await r.host.may("Agent", { subagent_type: "fv-animator", description, prompt });
    };
    await call("Listed", "Answers: does it move well?");
    await call("Not yet on the page", "Answers: Is it loud enough?");
    const work = (await r.app("films/lio")).body.work as RoomWork;
    assert.deepEqual(
      work.helpers.map((h) => h.question),
      ["Is it loud enough?", "Does it move well?"],
    );
  }));

test("a source of this Mac is told to the app by its last two parts alone", () => {
  const sourceOf = (source: string) =>
    readFind(JSON.stringify({ kind: "test", title: "A", source })).find?.source;
  assert.equal(sourceOf(`${homedir()}/games/dino/art/egg.png`), "art/egg.png");
  assert.equal(sourceOf("~/notes.txt"), "notes.txt");
  assert.equal(sourceOf("file:///Volumes/disk/my%20game/"), "disk/my game");
  assert.equal(sourceOf("dino/art"), "dino/art");
  assert.equal(sourceOf("https://a.example/b/c/d"), "https://a.example/b/c/d");
});

test("a find with one wrong field is shown without it, and who saves it hears why at once", () =>
  exploring(async (r) => {
    const find = { kind: "test", title: "Egg", source: "a.example/page", licence: 7 };
    const content = JSON.stringify(find);
    const input = { file_path: join(r.dir, "finds/egg.json"), content };
    const told = await r.client.host({
      ...{ kind: "may", session: "s1", who: "helper", cwd: r.folder, agent: "fv-animator" },
      ...{ tool: "Write", input },
    });
    assert.equal(told.deny, undefined);
    assert.match(told.say ?? "", /finds\/egg\.json: "source" must be .*shown without "source"/);
    assert.match(told.say ?? "", /"licence" .*shown without "licence"/);
    r.put("finds/egg.json", content);
    assert.deepEqual((await tableOf(r))?.finds[0]?.find, { kind: "test", title: "Egg" });

    // One that a shell wrote is told by the next hook, and no second time.
    r.put("finds/hen.json", JSON.stringify({ kind: "test", title: "Hen", more: "x" }));
    const next = () =>
      r.client.host({
        kind: "may",
        session: "s1",
        who: "main",
        cwd: r.folder,
        tool: "Read",
        input: {},
      });
    assert.match((await next()).say ?? "", /finds\/hen\.json: "more"/);
    assert.doesNotMatch((await next()).say ?? "", /finds\//);
  }));

test("a find that lacks its kind or title is not shown", () => {
  assert.equal(readFind('{"title":"A","source":"x y"}').find, undefined);
});
