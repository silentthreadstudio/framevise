/** What the page said and the server gave, to the sentences the author reads. */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { type Heard, judge } from "../../src/jobs/fonts/judge.ts";
import type { Said } from "../../src/jobs/fonts/page.ts";

const said = (named: string, over: Partial<Said> = {}): Said => {
  const families = named.split(",");
  return {
    named: families,
    weight: "400",
    style: "normal",
    there: true,
    exact: true,
    skipped: false,
    own: false,
    by: { [families[0] as string]: "Ag" },
    ...over,
  };
};

const heard = (text: Said, served = "", failed = ""): Heard => ({
  said: [text],
  unseen: [],
  web: [],
  served: served ? served.split(",") : [],
  failed: failed ? failed.split(",") : [],
});

const bundled = { own: true };

/** A name, what was heard, and what each sentence is to say (none for a right font). */
const TABLE: [string, Heard, RegExp[]][] = [
  ["a font of the film", heard(said("Own")), []],
  ["nobody has it", heard(said("Zz", { there: false, by: {} })), [/^Zz is on neither/]],
  ["not downloaded", heard(said("Zz", { there: false }), "", "Zz"), [/Zz 400 could not be fet/]],
  ["given, and unreadable", heard(said("Zz", { there: false }), "Zz"), [/Zz 400 could not be/]],
  [
    "Inter italic offline: the renderer's own faces lack it",
    heard(said("Inter", { ...bundled, style: "italic", exact: false }), "", "Inter"),
    [/Inter 400 italic could not be fetched/],
  ],
  [
    "Helvetica 600, drawn from an Inter that failed",
    heard(said("Helvetica", { ...bundled, weight: "600", exact: false }), "", "Inter"),
    [/Helvetica 600 could not be fetched/],
  ],
  ["Inter 400 offline: the renderer has it", heard(said("Inter", bundled), "", "Inter"), []],
  [
    "a letter the renderer's faces lack, offline",
    heard(said("Inter", { ...bundled, by: { Inter: "A", "": "ż" } }), "", "Inter"),
    [/Inter 400 could not be fetched/],
  ],
  [
    "the film's font first, Arial 600 behind it",
    heard(said("Own,Arial", { weight: "600", exact: false }), "", "Inter"),
    [],
  ],
  ["the film's font first, a failed one behind", heard(said("Own,Zz"), "", "Zz"), []],
  [
    "a letter the first lacks, the next one failed",
    heard(said("Own,Zz", { by: { Own: "A", "": "日" } }), "", "Zz"),
    [/Zz 400 could not be fetched/],
  ],
  [
    "a letter the first lacks, a later one holds it",
    heard(said("Own,Zz,Kana", { by: { Own: "A", Kana: "日" } }), "", "Zz"),
    [/Zz 400 could not be fetched/],
  ],
  [
    "an arrow or a tick the renderer's faces lack, offline",
    heard(said("Inter", { ...bundled, by: { Inter: "Go", "": "→✓" } }), "", "Inter"),
    [],
  ],
  [
    "a font its file lets the browser skip",
    heard(said("Own", { by: { "": "Ag" }, skipped: true })),
    [/^Own was not drawn.*font-display: optional.*font-display: block/],
  ],
  [
    "a name in other letters than the source's",
    heard(said("zz test", { there: false, by: {} })),
    [/exact spelling and capitals/],
  ],
  ["an arrow the font never had", heard(said("Lora", { by: { Lora: "Go", "": "→" } })), []],
];

describe("judge", () => {
  for (const [name, input, want] of TABLE) {
    test(name, () => {
      const { standIns } = judge(input);
      assert.equal(standIns.length, want.length, standIns.join("\n"));
      for (const [i, sentence] of want.entries()) assert.match(standIns[i] as string, sentence);
    });
  }

  test("notes a made-up face and missing letters or digits of a done render, not symbols", () => {
    const made = judge(heard(said("League Gothic", { weight: "700", exact: false })));
    assert.deepEqual(made.standIns, []);
    assert.match(made.notes.join(), /League Gothic 700 has no face of its own/);
    const lacking = judge(heard(said("Own", { by: { Own: "A", "": "ż7→" } })));
    assert.deepEqual(lacking.notes, ["Own has no ż7, drawn in another font"]);
  });

  test("names another web host, and a family to drop, and what could not be asked", () => {
    const got = judge({
      ...heard(said("Zz", { there: false }), "Zz"),
      web: ["cdn.example.com"],
      unseen: ["a frame ad"],
    });
    assert.deepEqual(got.broken, ["Zz"]);
    assert.match(got.standIns.join(), /loads a font from cdn\.example\.com/);
    assert.match(got.notes.join(), /could not check the fonts of a frame ad/);
  });
});
