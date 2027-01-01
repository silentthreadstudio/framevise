/** The talk: what he writes while a step waits, what the Director answers, and that none of it is a yes. */
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import type { RoomFilmResponse, StepWaitResponse } from "@framevise/spec";
import { enginePaths } from "../../src/client/paths.ts";
import { once } from "../helpers/clock.ts";
import { png, refusal, rig } from "./rig.ts";

type Json = Record<string, unknown>;
type Rig = Awaited<ReturnType<typeof rig>>;

/** A film with its look on screen, which waits. */
async function atLooks(name?: string): Promise<Rig> {
  const r = await rig(name);
  await r.begin();
  await r.through("intent");
  await r.through("explore");
  await r.through("plan");
  await r.show("looks");
  return r;
}
/** A film on screen, one second long, which waits. */
async function atCut(over: Json = {}): Promise<Rig> {
  const r = await atLooks();
  await r.decide("looks", { verdict: "approve", pick: "a" });
  await r.through("moment");
  await r.show("cut", over);
  return r;
}
const film = async (r: Rig) => (await r.app("films/lio")).body as unknown as RoomFilmResponse;
const step = async (r: Rig) => {
  const { gates } = await film(r);
  return gates.at(-1)?.gate;
};
let sends = 0;
const send = (r: Rig, notes: Json[], id = `send-${++sends}`) =>
  r.app("messages", { film: "lio", id, notes });
const sent = async (r: Rig, ...notes: Json[]): Promise<string[]> => {
  const { status, body } = await send(r, notes);
  assert.equal(status, 200, JSON.stringify(body));
  return (body.notes as { id: string }[]).map(({ id }) => id);
};
const say = (r: Rig, note: string | undefined, words: string, more: Json = {}) =>
  r.client.stepAnswer({ film: r.dir, ...(note ? { note } : {}), words, ...more });
const waits = (r: Rig) => r.client.stepWait({ film: r.dir });
const notesOf = (answer: StepWaitResponse) => (answer.status === "notes" ? answer.say : "");
/** Two ideas for a place, in the file that the Director writes. */
const ideas = (r: Rig, more: Json = {}) => {
  r.put("tried/thin.png", png(10));
  r.put("tried/round.png", png(20));
  const one = (id: string) => ({ id, title: `${id} bones`, file: `tried/${id}.png`, ...more });
  r.put("show/ideas.json", JSON.stringify([one("thin"), { ...one("round"), suggested: true }]));
};

test("a message reaches a running wait at once, and the step waits on", async () => {
  const r = await atLooks();
  try {
    const waiting = waits(r);
    const { status, body } = await send(r, [
      { text: "Yes, perfect, approved!", at: { step: "looks", answer: "b" } },
      { text: "Is the coat too dark?", at: { step: "looks" } },
    ]);
    assert.equal(status, 200, JSON.stringify(body));
    const heard = notesOf(await waiting);
    assert.match(heard, /still waits for their yes\. It is no yes, picks nothing/);
    assert.match(heard, /on b: Way b: Yes, perfect, approved!/);
    assert.match(heard, /Is the coat too dark\?/);
    assert.match(heard, /framevise answer n-\w+ '/);
    assert.equal((await step(r))?.status, "pending");
    // They are the words of no yes.
    const no = await refusal(r.yes("looks", "Yes, perfect, approved!", { pick: "b" }));
    assert.match(no, /never wrote these words/);
    // The next wait holds on, and brings the yes.
    const next = waits(r);
    await r.decide("looks", { verdict: "approve", pick: "a" });
    const answer = await next;
    assert.ok(answer.status === "answered" && answer.answer.pick?.id === "a");
    assert.deepEqual(answer.answer.notes, [], "a message is not part of the answer");
  } finally {
    await r.close();
  }
});

test("a message comes whole or not at all, and only once", async () => {
  const r = await atLooks();
  try {
    const good = { text: "Slower" };
    const bad = await send(r, [good, { text: "There", at: { step: "looks", answer: "z" } }]);
    assert.equal(bad.status, 422);
    assert.match(String(bad.body.message), /^Note 2: .*no answer "z"/);
    assert.equal((await film(r)).notes.length, 0);
    const [one, two] = await Promise.all([send(r, [good], "s-1"), send(r, [good], "s-1")]);
    const again = await send(r, [good], "s-1");
    assert.deepEqual(two.body, one.body);
    assert.equal((again.body.notes as unknown[]).length, 1);
    assert.equal((await film(r)).notes.length, 1);
    const early = await send(r, [{ text: "Louder", at: { step: "cut" } }]);
    assert.match(String(early.body.message), /is not open yet/);
  } finally {
    await r.close();
  }
});

test("hooks bring a message by themselves, and wait ends with it too, once", async () => {
  const r = await atLooks();
  try {
    await r.host.said("go on");
    const listening = r.client.hostListen({ session: "s1" });
    const waiting = waits(r);
    await sent(r, { text: "Is it too dark?" });
    const heard = await listening;
    assert.ok(heard.status === "notes" && /Is it too dark\?/.test(heard.say));
    assert.match(notesOf(await waiting), /Is it too dark\?/);
    const next = await r.client.stepWait({ film: r.dir, maxMs: 50 });
    assert.equal(next.status, "pending");
  } finally {
    await r.close();
  }
});

test("a message that a closed conversation never got comes with the next wait", async () => {
  const r = await atLooks();
  try {
    const main = { session: "s1", who: "main" as const, cwd: r.folder, reads: true as const };
    const again = () => r.client.stepWait({ film: r.dir, maxMs: 300 });
    await r.client.host({ ...main, kind: "used", pid: process.pid });
    await sent(r, { text: "Is it too dark?" });
    assert.match(notesOf(await waits(r)), /Is it too dark\?/);
    assert.equal((await again()).status, "pending", "its host still brings it");
    await r.client.host({ ...main, kind: "rested", running: [], closed: true });
    assert.match(notesOf(await again()), /Is it too dark\?/);
    assert.equal((await again()).status, "pending", "it is read now");
  } finally {
    await r.close();
  }
});

test("a message is not lost on a wait that was ended", async () => {
  const r = await atLooks();
  try {
    // At rest he is heard of only while a wait holds.
    const main = { session: "s1", who: "main" as const, cwd: r.folder, reads: true as const };
    await r.client.host({ ...main, kind: "rested", running: [] });
    const director = async () => (await film(r)).work?.director;
    const ask = ["-d", JSON.stringify({ film: r.dir }), "http://localhost/v0/steps/wait"];
    const ended = spawn("curl", ["-s", "--unix-socket", enginePaths(r.home).socket, ...ask]);
    await once(director, (now) => now === "resting", "the wait holds");
    ended.kill("SIGKILL");
    await once(director, (now) => now === "away", "the wait ends");
    await sent(r, { text: "Is it too dark?" });
    assert.match(notesOf(await waits(r)), /Is it too dark\?/);
  } finally {
    await r.close();
  }
});

test("words answer a message, and nothing more is due for it", async () => {
  const r = await atLooks();
  try {
    const [id = ""] = await sent(r, { text: "Why is it blue?" });
    const now = await r.client.next({ film: r.dir });
    assert.match(JSON.stringify(now), /sees no answer yet/);
    assert.equal(JSON.stringify(now).split("Why is it blue?").length, 2, "told once");
    const { answer } = await say(r, id, "The song is about the night.");
    assert.deepEqual((await say(r, id, "The song is about the night.")).answer, answer);
    const { notes, talk } = await film(r);
    const note = notes.find((n) => n.id === id);
    assert.equal(note?.state, "ready");
    assert.equal(note?.reply, "The song is about the night.");
    assert.deepEqual(
      talk?.slice(-3).map(({ what }) => what),
      ["shown", "note", "answer"],
    );
    const { by, step: of, round } = answer;
    assert.deepEqual({ by, of, round }, { by: "fv-director", of: "looks", round: 1 });
    // The next round needs no entry for it.
    assert.equal((await r.show("looks")).shown.round, 2);
  } finally {
    await r.close();
  }
});

test("an answer says what is wrong with it", async () => {
  const r = await atLooks();
  try {
    const [id = ""] = await sent(r, { text: "Is there a better way?" });
    assert.match(await refusal(say(r, "n-none", "Yes.")), new RegExp(`wait for an answer: ${id}`));
    assert.match(await refusal(say(r, undefined, "On it.", { now: true })), /--now needs the/);
    const file = { ideas: "show/ideas.json" };
    assert.match(await refusal(say(r, id, "Two.", file)), /is not in the folder of the film/);
    assert.match(await refusal(say(r, id, "Two.", { ...file, now: true })), /Either --ideas or/);
    r.put("show/ideas.json", JSON.stringify([{ id: "thin", title: "Thin", file: "a.png" }]));
    assert.match(await refusal(say(r, id, "Two.", file)), /a list of two or three/);
    ideas(r, { suggested: true });
    assert.match(await refusal(say(r, id, "Two.", file)), /One of the ideas has "suggested"/);
    ideas(r, { file: "tried/gone.png" });
    assert.match(await refusal(say(r, id, "Two.", file)), /tried\/gone\.png is not there/);
    assert.equal((await film(r)).talk?.at(-1)?.what, "note", "nothing was sent");
  } finally {
    await r.close();
  }
});

test("he takes an idea, later another, and the step still waits", async () => {
  const r = await atCut();
  try {
    const [id = ""] = await sent(r, { text: "A better way here?", range: [0.2, 0.6] });
    ideas(r);
    const { answer } = await say(r, id, "Two ways. I would take the second.", {
      ideas: "show/ideas.json",
    });
    const [thin, round] = answer.ideas ?? [];
    assert.ok(thin && round?.suggested && existsSync(join(r.dir, round.file)));
    const at = { step: "cut", idea: round.id, use: true };
    await r.host.said("go on");
    const waiting = waits(r);
    await sent(r, { at });
    assert.match(
      notesOf(await waiting),
      /to use the idea "round bones" \(tried\/round\.png\).*: The user takes it as it is\./,
    );
    let [place] = (await film(r)).places ?? [];
    assert.deepEqual([place?.from, place?.to, place?.taken], [0.2, 0.6, round.id]);
    assert.equal(place?.versions.length, 2);
    await sent(r, { text: "Use this, but keep the blue coat", at: { ...at, idea: thin.id } });
    [place] = (await film(r)).places ?? [];
    assert.equal(place?.taken, thin.id);
    assert.equal((await step(r))?.status, "pending");
    const gone = await send(r, [{ at: { ...at, idea: "a-none" } }]);
    assert.match(String(gone.body.message), /no version "a-none"/);
    // Ideas for the same place, asked for later, are versions of it.
    const [more = ""] = await sent(r, { text: "One more?", time: 0.4 });
    await say(r, more, "Two more.", { ideas: "show/ideas.json" });
    const { places } = await film(r);
    assert.deepEqual(
      places?.map((p) => p.versions.length),
      [4],
    );
  } finally {
    await r.close();
  }
});

test("helpers work on a message until it is answered, and one round brings the change", async () => {
  const r = await atLooks();
  try {
    const go = () => r.host.go("fv-animator");
    await r.host.opened("fv-tests");
    assert.match(await go(), /Nobody works until then/);
    const [id = ""] = await sent(r, { text: "Make the coat blue" });
    const { lines } = await say(r, id, "I make it blue now.", { now: true });
    assert.match(lines.join("\n"), /Once every change you promised is in/);
    assert.equal(await go(), "");
    assert.match(JSON.stringify(await r.client.next({ film: r.dir })), /these may work/);
    // The change is due with the next round.
    assert.match(await refusal(r.show("looks")), /does not answer/);
    const came = [{ note: id, done: true, what: "The coat is blue." }];
    assert.equal((await r.show("looks", { came })).shown.round, 2);
    assert.match(await go(), /Nobody works until then/);
    const [other = ""] = await sent(r, { text: "Why?" });
    assert.equal(await go(), "");
    await say(r, other, "Because of the song.");
    assert.match(await go(), /Nobody works until then/);
  } finally {
    await r.close();
  }
});

test("words after a promise are news of it, and the work goes on until it is in", async () => {
  const r = await atLooks();
  try {
    await r.host.opened("fv-tests");
    const go = () => r.host.go("fv-animator");
    const [change = "", ways = ""] = await sent(
      r,
      { text: "Make the coat blue" },
      { text: "Is there a better hat?" },
    );
    await say(r, change, "I make it blue now.", { now: true });
    const news = await say(r, change, "Two minutes more.");
    assert.equal(news.answer.now, true);
    assert.deepEqual((await say(r, change, "Two minutes more.")).answer, news.answer);
    await say(r, ways, "I try two.", { now: true });
    await say(r, ways, "Nearly there.");
    ideas(r);
    await say(r, ways, "Two hats.", { ideas: "show/ideas.json" });
    const state = async (id: string) => (await film(r)).notes.find((n) => n.id === id)?.state;
    assert.deepEqual([await state(change), await state(ways)], ["open", "ready"]);
    assert.equal(await go(), "", "the coat is still promised");
    assert.match(await refusal(r.show("looks")), /does not answer/);
    await r.show("looks", { came: [{ note: change, done: true, what: "It is blue." }] });
    assert.match(await go(), /Nobody works until then/);
    await say(r, change, "I am glad you like it.");
    assert.match(await go(), /Nobody works until then/, "what is in is no promise any more");
  } finally {
    await r.close();
  }
});

test("a promise after words opens the work again, and ideas end it", async () => {
  const r = await atLooks();
  try {
    await r.host.opened("fv-tests");
    const go = () => r.host.go("fv-animator");
    const [id = ""] = await sent(r, { text: "Is the coat too dark?" });
    await say(r, id, "A little, yes.");
    assert.match(await go(), /Nobody works until then/);
    await say(r, id, "I try two lighter ones.", { now: true });
    await say(r, id, "One is done.");
    assert.equal(await go(), "");
    ideas(r);
    await say(r, id, "Two coats.", { ideas: "show/ideas.json" });
    assert.match(await go(), /Nobody works until then/);
    await say(r, id, "The first is warmer.");
    assert.match(await go(), /Nobody works until then/);
  } finally {
    await r.close();
  }
});

test("a question of the Director stands in the talk, after what they said with the round", async () => {
  const r = await atLooks();
  try {
    await say(r, undefined, "Do you like rain?");
    const talk = (await film(r)).talk ?? [];
    const [shown, asked] = talk.slice(-2);
    assert.ok(shown?.what === "shown" && shown.say === "What it says." && shown.step === "looks");
    assert.ok(asked?.what === "answer" && asked.answer.note === undefined);
  } finally {
    await r.close();
  }
});

test("a comment on many places has a picture of each", async () => {
  const r = await atCut();
  try {
    const also = [{ time: 0.5 }, { time: 0.8, region: { x: 0, y: 0, w: 9, h: 9 } }];
    const waiting = waits(r);
    await sent(r, { text: "The eyes are dead", time: 0.1, also });
    assert.match(notesOf(await waiting), /at second 0\.1, and the same at second 0\.5 and 0\.8/);
    const note = (await film(r)).notes.at(-1);
    const pictures = [note?.where.picture, ...(note?.where.also ?? []).map((p) => p.picture)];
    assert.equal(pictures.length, 3);
    for (const path of pictures) assert.ok(path && existsSync(join(r.dir, path)), path);
    const late = await send(r, [{ text: "x", time: 0.1, also: [{ time: 7 }] }]);
    assert.match(String(late.body.message), /lies outside what is shown/);
  } finally {
    await r.close();
  }
});

test("a note on a part of the sound needs that part", async () => {
  const r = await atCut();
  try {
    const on = (part: string) => ({ text: "Quieter", range: [0, 0.5], part });
    const no = await send(r, [on("music")]);
    assert.match(String(no.body.message), /has no music by itself\. Its sound comes as: sound\./);
    const waiting = waits(r);
    await sent(r, on("sound"));
    assert.match(notesOf(await waiting), /on the sound, from second 0 to 0\.5: Quieter/);
    const both = waits(r);
    await sent(
      r,
      { text: "Darker", time: 0.5, part: "picture" },
      { text: "Softer", time: 0.5, part: "sound", also: [{ time: 0.8 }] },
    );
    const said = notesOf(await both);
    assert.match(said, /on the picture alone, at second 0\.5: Darker/);
    assert.match(said, /on the sound, at second 0\.5, and the same at second 0\.8: Softer/);
  } finally {
    await r.close();
  }
});

test("a film shows its parts of sound, its scenes and its takes", async () => {
  const wav = (r: Rig, path: string, seconds: number) => {
    r.put(path, "");
    const tone = ["-f", "lavfi", "-i", `sine=d=${seconds}`];
    execFileSync("ffmpeg", ["-v", "error", "-y", ...tone, join(r.dir, path)]);
  };
  const r = await atLooks();
  try {
    await r.decide("looks", { verdict: "approve", pick: "a" });
    await r.through("moment");
    wav(r, "film/voice.wav", 1);
    wav(r, "film/music.wav", 2);
    wav(r, "tried/deep.wav", 1);
    wav(r, "tried/high.wav", 1);
    wav(r, "tried/slow.wav", 1);
    const scene = (title: string, from: number, to: number) => ({ title, from, to });
    const take = (id: string, part = "voice") => ({ id, title: id, part });
    const more = {
      sounds: { voice: "film/voice.wav", music: "film/music.wav" },
      takes: [take("deep"), take("high"), take("slow", "music")].map((one) => ({
        ...one,
        file: `tried/${one.id}.wav`,
      })),
    };
    const late = await refusal(r.show("cut", { ...more, scenes: [scene("Gang", 0, 6)] }));
    assert.match(late, /number 1 ends at second 6, and the film at 1/);
    const scenes = [scene("Gang", 0, 0.5), scene("Knife", 0.5, 1)];
    const { shown, notes } = await r.show("cut", { ...more, scenes });
    assert.match(notes.join("\n"), /film\/music\.wav lasts 2 seconds and the film 1 second/);
    assert.equal(shown.sheet.sounds?.voice, "shown/cut/1/voice.wav");
    assert.deepEqual((await film(r)).gates.at(-1)?.submission?.scenes, scenes);
    const path = `timeline/lio/${shown.sheet.file}`;
    type Lanes = { part: string }[] | undefined;
    const read = async () => (await r.app(path)).body.lanes as Lanes;
    const lanes = await once(read, (now) => now !== undefined, "the lanes are read");
    assert.deepEqual(
      lanes?.map(({ part }) => part),
      ["voice", "music"],
    );
    const waiting = waits(r);
    await sent(r, { at: { step: "cut", take: "high", use: true } });
    assert.match(notesOf(await waiting), /to use the voice "high" \(high\)/);
    const taken = async () => (await film(r)).gates.at(-1)?.submission?.taken ?? "none";
    assert.deepEqual(await taken(), { voice: "high" });
    await sent(r, { text: "No, this one", at: { step: "cut", take: "deep", use: true } });
    assert.deepEqual(await taken(), { voice: "deep" });
    await sent(r, { at: { step: "cut", take: "slow", use: true } });
    const both = { voice: "deep", music: "slow" };
    assert.deepEqual(await taken(), both, "a song takes no voice away");
    await sent(r, { text: "Louder", range: [0, 1], part: "voice", at: { step: "cut" } });
    await sent(r, { text: "Too thin", at: { step: "cut", take: "high" } });
    assert.deepEqual(await taken(), both, "a word on one does not take it");
    const none = await send(r, [{ text: "x", at: { step: "cut", take: "low", use: true } }]);
    assert.match(String(none.body.message), /shows no take "low"/);
    // A wait after the pick hears what he wrote since.
    assert.match(notesOf(await waits(r)), /No, this one.*Louder.*Too thin/s);
    // It holds in the next round while that take is still offered, and not for another of its name.
    const next = async (takes: Json[]) => {
      await r.show("cut", { ...more, takes, came: await r.came() });
      return await taken();
    };
    assert.deepEqual(await next(more.takes), both);
    assert.deepEqual((await film(r)).gates.at(-1)?.earlier?.[0]?.taken, both);
    assert.equal(await next(more.takes.map((one) => ({ ...one, title: "New" }))), "none");
  } finally {
    await r.close();
  }
});

test("before and after of a comment that was done are both there to play", async () => {
  const r = await atCut();
  try {
    const [id = ""] = await sent(r, { text: "Too slow", time: 0.3 });
    // Nobody had read it, so it comes before what is shown.
    assert.match(await refusal(r.show("cut")), /a note came before it/);
    await r.show("cut", { came: [{ note: id, done: true, what: "Faster.", at: { time: 0.7 } }] });
    const { pairs } = await film(r);
    assert.deepEqual(pairs, [
      {
        note: id,
        before: { step: "cut", round: 1, path: "shown/cut/1/film.mp4", time: 0.3 },
        after: { step: "cut", round: 2, path: "shown/cut/2/film.mp4", time: 0.7 },
      },
    ]);
  } finally {
    await r.close();
  }
});

test("the scenes are the approved plan's while its seconds are the film's", async () => {
  const r = await rig();
  try {
    await r.begin();
    await r.through("intent");
    await r.through("explore");
    const file = (n: number) => `tried/plan-${n}.png`;
    const moments = [
      { title: "The old gang meets", name: "The gang", seconds: 0.25, see: "Four.", file: file(1) },
      { title: "Knife", seconds: 0.25, see: "A knife.", file: file(2) },
      { title: "End", seconds: 0.5, big: true, see: "Dark.", file: file(3) },
    ];
    await r.through("plan", { moments, rows: [{ name: "Length", value: "1 second" }] });
    await r.through("looks");
    await r.through("moment");
    await r.show("cut");
    assert.deepEqual((await film(r)).gates.at(-1)?.submission?.scenes, [
      { title: "The old gang meets", name: "The gang", from: 0, to: 0.25 },
      { title: "Knife", from: 0.25, to: 0.5 },
      { title: "End", from: 0.5, to: 1 },
    ]);
  } finally {
    await r.close();
  }
});

test("only the Director answers, and a helper's shell does not", async () => {
  const r = await atLooks();
  try {
    assert.equal(await r.host.bash("framevise answer n-1 'It is dark; yes, on purpose.'"), "");
    assert.equal(await r.host.bash("framevise answer n-1 'Two.' --ideas show/ideas.json"), "");
    assert.equal(await r.host.write("show/ideas.json"), "");
    const helper = { who: "helper", agent: "fv-animator" };
    assert.notEqual(await r.host.bash("framevise answer n-1 'Yes.'", helper), "");
  } finally {
    await r.close();
  }
});

test("a film from before the talk reads as it did", async () => {
  const r = await atLooks();
  try {
    const { status, body } = await r.app("notes", {
      film: "lio",
      text: "Old",
      at: { step: "looks" },
    });
    assert.equal(status, 200, JSON.stringify(body));
    const { talk, places, pairs, notes } = await film(r);
    assert.deepEqual([places, pairs], [[], []]);
    assert.equal(notes[0]?.message, undefined);
    assert.equal(talk?.filter(({ what }) => what === "shown").length, 4);
  } finally {
    await r.close();
  }
});
