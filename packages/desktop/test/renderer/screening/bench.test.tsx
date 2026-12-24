import { afterEach, describe, expect, test } from "bun:test";
import type { Note } from "@framevise/spec";
import { renderToStaticMarkup } from "react-dom/server";
import { rowsOf, silentKeyValues } from "../../../scripts/measure/bench.ts";
import { foldKey, useFold } from "../../../src/renderer/features/screening/fold.ts";
import { command } from "../../../src/renderer/features/screening/keys.ts";
import { readFilm } from "../../../src/renderer/features/screening/load.ts";
import { moment } from "../../../src/renderer/features/screening/model.ts";
import { NotesList } from "../../../src/renderer/features/screening/NotesList.tsx";
import {
  about,
  numbered,
  placed,
  stacked,
  when,
} from "../../../src/renderer/features/screening/notes.ts";
import { sceneAt, scenesOf, stretch } from "../../../src/renderer/features/screening/scenes.ts";
import { soundOf } from "../../../src/renderer/features/screening/sound.ts";
import {
  bars,
  ruler,
  type Sound,
  Timeline,
  together,
} from "../../../src/renderer/features/screening/Timeline.tsx";
import type { Transport } from "../../../src/renderer/features/screening/transport.ts";
import type { TimelineState } from "../../../src/renderer/shared/engine/use-timeline.ts";

const note = (id: string, where: Note["where"], state: Note["state"] = "open"): Note => ({
  id,
  kind: "text",
  where,
  text: id,
  state,
});

test("a time reads as minutes and seconds, never rounded up into the next", () => {
  expect(moment(17)).toBe("0:17.00");
  expect(moment(1.6)).toBe("0:01.60");
  expect(moment(59.999)).toBe("0:59.99");
  expect(moment(600 / 30, 1)).toBe("0:20.0");
  expect(moment(75, 0)).toBe("1:15");
});

describe("scenes", () => {
  const beats = JSON.stringify({
    beats: [
      { id: "b1-open", title: "Open", dur: 6.5 },
      { id: "b2-turn", dur: 8 },
    ],
  });

  test("are the film's beats, named by their titles, each after the last", () => {
    expect(scenesOf(beats)).toEqual([
      { id: "b1-open", name: "Open", from: 0, dur: 6.5 },
      { id: "b2-turn", name: "B2 turn", from: 6.5, dur: 8 },
    ]);
    expect(sceneAt(scenesOf(beats), 6.4)?.name).toBe("Open");
    expect(sceneAt(scenesOf(beats), 6.5)?.name).toBe("B2 turn");
  });

  test("are a one-composition film's windows", () => {
    const windows = JSON.stringify({ composition: { windows: [{ id: "turn", from: 8, to: 14 }] } });
    expect(scenesOf(windows)).toEqual([{ id: "turn", name: "Turn", from: 8, dur: 6 }]);
  });

  test("are none when one has no length, and the film still reads", () => {
    const film = { fps: 30, formats: { "16x9": { w: 1920, h: 1080 } }, beats: [{ id: "a" }] };
    expect(scenesOf(JSON.stringify(film))).toEqual([]);
    expect(readFilm(JSON.stringify(film))).toEqual({ fps: 30, formats: film.formats });
  });

  test("of a beat's render are that beat alone, from its own start", () => {
    expect(stretch(scenesOf(beats), "b2-turn")).toEqual({
      offset: 6.5,
      scenes: [{ id: "b2-turn", name: "B2 turn", from: 0, dur: 8 }],
    });
    expect(stretch(scenesOf(beats), undefined).offset).toBe(0);
  });
});

describe("notes", () => {
  const notes = [
    note("whole", {}),
    note("later", { time: 26 }),
    note("closed", { time: 1 }, "closed"),
    note("stretch", { range: [4, 6.5], part: "music" }),
  ];

  test("are numbered in the order of their times, closed ones left out", () => {
    expect(numbered(notes).map((n) => [n.number, n.note.id])).toEqual([
      [1, "stretch"],
      [2, "later"],
      [3, "whole"],
    ]);
  });

  test("sit on the video only where it shows their time", () => {
    expect(placed(note("a", { time: 8 }), 6.5, 8)).toEqual({ from: 1.5 });
    expect(placed(note("a", { time: 2 }), 6.5, 8)).toBeUndefined();
    expect(placed(note("a", { range: [5, 99] }), 6.5, 8)).toBeUndefined();
    expect(placed(note("a", { range: [7, 99] }), 6.5, 8)).toEqual({ from: 0.5, to: 8 });
    expect(placed(note("a", {}), 0, 8)).toBeUndefined();
  });

  test("say when and on what in words", () => {
    expect(when(note("a", { range: [24.2, 26.4] }))).toBe("0:24.2 to 0:26.4");
    expect(when(note("a", { time: 17 }))).toBe("0:17.00");
    expect(about(note("a", { part: "music" }))).toBe("Music, open");
    expect(about(note("a", { format: "9x16" }, "ready"))).toBe("Tall 9:16, fix ready");
    expect(about(note("a", {}))).toBe("Open");
  });

  test("are listed with no control that makes one", () => {
    const html = renderToStaticMarkup(
      <NotesList
        notes={numbered(notes)}
        selected="later"
        reaches={({ note }) => note.where.time !== undefined}
        onPick={() => {}}
        onFold={() => {}}
      />,
    );
    expect(html).toContain("Your notes");
    expect(html.match(/<li>/g)).toHaveLength(3);
    // A note with nowhere to go is read, not pressed.
    expect(html.match(/<button[^>]*class="note"/g)).toHaveLength(1);
    expect(html).toContain('aria-current="true"');
    expect(html).not.toMatch(/<textarea|<input/);
    expect(html).not.toMatch(/new note|add note/i);
  });
});

test("L is the room's, N is left free, and typed words are left alone", () => {
  const press = (key: string, tag = "body") => command({ key, shift: false, chord: false, tag });
  expect(press("l")).toEqual({ do: "lanes" });
  expect(press("n")).toBeUndefined();
  expect(press("N")).toBeUndefined();
  expect(press("l", "textarea")).toBeUndefined();
  const letters = [..."abcdefghijklmnopqrstuvwxyz"].flatMap((k) => press(k)?.do ?? []);
  expect(letters).toEqual(["beat", "format", "toggle", "lanes", "mute", "take"]);
});

test("pins that would lie on each other are kept as one", () => {
  const at = (...times: number[]) => times.map((from) => ({ from }));
  const groups = (total: number, width: number) =>
    stacked(at(1, 1, 1.5, 10, 20), total, width).map((g) => g.length);
  // 320 px for 30 s: a pin needs 3 s to itself.
  expect(groups(30, 320)).toEqual([3, 1, 1]);
  // Wide enough, only those at one time stay together.
  expect(groups(30, 3200)).toEqual([2, 1, 1, 1]);
  expect(groups(30, 0)).toEqual([1, 1, 1, 1, 1]);
});

function Folded({ format, upright }: { format: string; upright: boolean }) {
  return <>{JSON.stringify(useFold(format, upright)[0])}</>;
}

describe("folding", () => {
  const kept = new Map<string, string>();
  const page = globalThis as unknown as Record<string, unknown>;
  const set = (narrow: boolean) => {
    page.localStorage = {
      getItem: (k: string) => kept.get(k) ?? null,
      setItem: (k: string, v: string) => kept.set(k, v),
    };
    page.matchMedia = () => ({ matches: narrow });
  };
  afterEach(() => {
    delete page.localStorage;
    delete page.matchMedia;
    kept.clear();
  });
  const read = (format: string, upright: boolean) => {
    const html = renderToStaticMarkup(<Folded format={format} upright={upright} />);
    return JSON.parse(html.replaceAll("&quot;", '"'));
  };

  test("starts open, but for an upright film first opened narrow", () => {
    set(false);
    expect(read("9x16", true)).toEqual({ lanes: false, notes: false });
    set(true);
    expect(read("9x16", true)).toEqual({ lanes: true, notes: false });
    expect(read("16x9", false)).toEqual({ lanes: false, notes: false });
  });

  test("is what was kept for that format and no other", () => {
    set(true);
    kept.set(foldKey("9x16"), '{"lanes":false,"notes":true}');
    expect(read("9x16", true)).toEqual({ lanes: false, notes: true });
    expect(read("4x5", false)).toEqual({ lanes: false, notes: false });
    kept.set(foldKey("4x5"), "not json");
    expect(read("4x5", false)).toEqual({ lanes: false, notes: false });
  });
});

describe("the lanes", () => {
  test("draw the loudest of each slice, and no more bars than a screen shows", () => {
    expect(bars([0, 1]).count).toBe(2);
    expect(bars(Array(4000).fill(0.5)).count).toBe(400);
    expect(bars([0, 1]).d).toContain("h.7v92h-.7z");
  });

  test("fold to one line that is as loud as the loudest", () => {
    const lane = (key: string, peaks: number[]) => ({ key, label: key, peaks });
    expect(together([lane("a", [0.1, 0.9]), lane("b", [0.5])])).toEqual([0.5, 0.9]);
  });

  test("have a ruler of at most about a dozen times", () => {
    expect(ruler(45).map((t) => t.label)).toContain("0:20");
    expect(ruler(3.6)[1]?.label).toBe("0:00.5");
    for (const total of [1, 45, 900, 3600]) expect(ruler(total).length).toBeLessThanOrEqual(12);
    expect(ruler(0)).toEqual([]);
  });
});

describe("lanes that are not there to draw", () => {
  const file = (path: string) => ({ "4x5": { path, bytes: 1 } });
  const part = { id: "film", files: file("film.mp4") } as unknown as Parameters<typeof soundOf>[1];
  const of = (state?: TimelineState) =>
    soundOf([part], part, "4x5", new Map(state ? [["film.mp4", state]] : []));

  test("are said to be on the way, or why not, and a silent part has none", () => {
    expect(of()).toEqual({ say: "Making the sound lanes." });
    expect(of("making")).toEqual({ say: "Making the sound lanes." });
    expect(of({ why: "The file is gone." })).toEqual({ say: "The file is gone." });
    const lanes = [{ part: "voice" as const, peaks: [1] }];
    expect(of({ timeline: { seconds: 1, lanes } }).lanes?.map((l) => l.label)).toEqual(["Voice"]);
  });

  const draw = (sound: Sound) =>
    renderToStaticMarkup(
      <Timeline
        transport={
          { subscribe: () => () => {}, current: () => ({}), go: () => {} } as unknown as Transport
        }
        rate={30}
        offset={0}
        enabled={false}
        checking={false}
        scenes={[]}
        sound={sound}
        rows={3}
        folded={false}
        onFold={() => {}}
        pins={[]}
        selected={undefined}
        onPick={() => {}}
        onPickMany={() => {}}
      />,
    );

  test("keep their room and say so, over a plain bar where no scene is timed", () => {
    const html = draw({ say: "Making the sound lanes." });
    expect(html).toContain("--rows:3");
    expect(html).toContain("Making the sound lanes.");
    expect(html).toContain('class="plain"');
    expect(html).not.toContain("data-scene");
    expect(draw({ lanes: [] })).toContain("This video has no sound.");
  });
});

test("a film with no sound reads so, and keeps its picture timing", () => {
  const values = silentKeyValues([20, 30, 40], 3);
  expect(values).toEqual({
    "space to picture: median, ms": 30,
    "space to picture: p95, ms": expect.any(Number),
    "space: presses unanswered": 0,
  });
  const run = { values, load: 1, notes: [], silent: true };
  const rows = rowsOf("tall", [run], 1).join("\n");
  expect(rows).toContain("| tall | space to sound: median, ms | no sound |");
  expect(rows).toContain("| tall | space to picture: median, ms | 30 |");
});

describe("rules that a test has to be able to break", () => {
  test("no note is placed past the end of its video", () => {
    expect(placed(note("late", { time: 20 }), 3, 8)).toBeUndefined();
    expect(placed(note("in", { time: 10 }), 3, 8)).toEqual({ from: 7 });
  });

  test("a scene with no length takes every scene's place with it", () => {
    const beats = [{ id: "b1", dur: 2 }, { id: "b2" }];
    expect(scenesOf(JSON.stringify({ beats }))).toEqual([]);
  });

  test("the folded line is as loud as what plays, not as the takes that do not", () => {
    const lane = (key: string, peaks: number[], dim = false) => ({ key, label: key, peaks, dim });
    const html = renderToStaticMarkup(
      <Timeline
        transport={
          { subscribe: () => () => {}, current: () => ({}), go: () => {} } as unknown as Transport
        }
        rate={30}
        offset={0}
        enabled={false}
        checking={false}
        scenes={[]}
        sound={{ lanes: [lane("on", [0.1, 0.1]), lane("off", [1, 1], true)] }}
        rows={2}
        folded={true}
        onFold={() => {}}
        pins={[]}
        selected={undefined}
        onPick={() => {}}
        onPickMany={() => {}}
      />,
    );
    expect(html).toContain(bars([0.1, 0.1]).d);
    expect(html).not.toContain(bars([1, 1]).d);
  });
});

test("the ruler of a beat's render tells the film's time, on round numbers", () => {
  expect(ruler(4, 3).map((t) => t.label)).toContain("0:05.0");
  expect(ruler(8, 14.5)[0]).toEqual({ at: 0.5, label: "0:15" });
  expect(ruler(45, 0)).toEqual(ruler(45));
});
