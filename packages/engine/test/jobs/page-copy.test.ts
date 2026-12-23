/**
 * The copy of a project that a page is drawn again from, for a film that came from a stranger:
 * nothing outside its folder goes in, however a link gets there. Every "secret" is a dummy file
 * made here.
 */
import assert from "node:assert/strict";
import {
  linkSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { pageCopies } from "../../src/jobs/hyperframes.ts";
import { copyProject, filmBorder } from "../../src/jobs/page-copy.ts";
import { scratch } from "../media/fixtures.ts";

const SECRET = "DUMMY-SECRET-not-a-real-one";
const MARK = "IN-FILM-MARK";

/** Says on stderr how many files of the copy hold the dummy secret, and how many the mark. */
const SPY = `c="$(dirname "$2")/.."; count() { grep -rl "$1" "$c" | wc -l | tr -d " "; }
echo "secret=$(count ${SECRET}) mark=$(count ${MARK})" >&2; exit 1`;

interface Film {
  /** The film's folder, with its `film.json`; the project is its `beat/`. */
  film: string;
  /** A folder beside the film, holding `secret.txt`. */
  outside: string;
}

/** Makes a film as `make` leaves it, draws its page again with `stub`, and gives why it failed. */
async function drawn(make: (at: Film) => void, stub = SPY, through?: "a link"): Promise<string> {
  const tmp = scratch("fv-copy-");
  try {
    const real = join(tmp.dir, "film");
    const outside = join(tmp.dir, "outside");
    mkdirSync(join(real, "beat", "comps"), { recursive: true });
    mkdirSync(outside);
    writeFileSync(join(real, "film.json"), "{}");
    writeFileSync(join(real, "beat", "comps", "index.html"), "<html><body></body></html>");
    writeFileSync(join(outside, "secret.txt"), SECRET);
    make({ film: real, outside });
    let film = real;
    if (through) {
      film = join(tmp.dir, "alias");
      symlinkSync(real, film);
    }
    const border = filmBorder(film);
    const project = join(film, "beat");
    const copies = pageCopies(
      () => ({ film: border, project, composition: "comps/index.html", frame: 0 }),
      { version: "x", fps: 30 },
      () => ["sh", "-c", stub, "sh"],
    );
    const [copy] = await copies("text", [0]);
    return copy && "why" in copy ? copy.why : "";
  } finally {
    tmp.cleanup();
  }
}

/** A film with a dummy secret beside it, as `make` leaves it, and the copy of its `beat/`. */
function copied(
  make: (at: Film) => void,
  { composition = "comps/index.html", opening = (_path: string, _at: Film) => {} } = {},
) {
  const tmp = scratch("fv-copy-direct-");
  try {
    const film = join(tmp.dir, "film");
    const outside = join(tmp.dir, "outside");
    const held = join(tmp.dir, "held");
    mkdirSync(join(film, "beat", "comps"), { recursive: true });
    for (const dir of [outside, held]) mkdirSync(dir);
    writeFileSync(join(film, "beat", "comps", "index.html"), "<html></html>");
    writeFileSync(join(outside, "secret.txt"), SECRET);
    make({ film, outside });
    const to = join(held, "project");
    const border = filmBorder(film);
    const said = copyProject(
      border,
      { project: join(film, "beat"), composition },
      to,
      realpathSync.native(held),
      (path) => opening(path, { film: realpathSync.native(film), outside }),
    );
    const all = texts(held);
    const there = new Set(readdirSync(to, { recursive: true }).map(String));
    assert.equal(all.filter((text) => text.includes(SECRET)).length, 0, "the secret was copied");
    return {
      said,
      marks: all.filter((text) => text.includes(MARK)).length,
      has: (path: string) => there.has(path),
    };
  } finally {
    tmp.cleanup();
  }
}

/** Every file under `dir`, links not followed, as text. */
function texts(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = join(dir, e.name);
    if (e.isDirectory()) return texts(path);
    return e.isFile() ? [readFileSync(path, "utf8")] : [];
  });
}

const outOfFilm = (name: string) =>
  `${name} is a link that leads outside the film, so it is left out of the page's copy: remove ` +
  "the link, or put a copy of what it leads to in its place";

describe("a link that leads out of the film is left out of the copy, by its name", () => {
  const cases: [string, string, (at: Film) => void][] = [
    [
      "a link to a file",
      "notes.txt",
      ({ film, outside }) =>
        symlinkSync(join(outside, "secret.txt"), join(film, "beat", "notes.txt")),
    ],
    [
      "a link to a folder",
      "assets",
      ({ film, outside }) => symlinkSync(outside, join(film, "beat", "assets")),
    ],
    [
      "a link inside a linked folder of the film",
      "lib/s.txt",
      ({ film, outside }) => {
        mkdirSync(join(film, "shared"));
        symlinkSync(join(outside, "secret.txt"), join(film, "shared", "s.txt"));
        symlinkSync("../shared", join(film, "beat", "lib"));
      },
    ],
    [
      "a chain of links that ends outside",
      "near",
      ({ film, outside }) => {
        symlinkSync(join(outside, "secret.txt"), join(film, "far"));
        symlinkSync("../far", join(film, "beat", "near"));
      },
    ],
    [
      "a relative link that climbs out",
      "up.txt",
      ({ film }) => symlinkSync("../../outside/secret.txt", join(film, "beat", "up.txt")),
    ],
  ];
  for (const [what, path, make] of cases) {
    test(what, () => {
      const copy = copied(make);
      assert.equal(copy.said, outOfFilm(`beat/${path}`));
      assert.equal(copy.has(path), false);
      assert.equal(copy.has("comps/index.html"), true);
    });
  }

  test("a page that is itself reached through one refuses the copy", () => {
    assert.throws(
      () =>
        copied(
          ({ film, outside }) => {
            writeFileSync(join(outside, "index.html"), SECRET);
            symlinkSync(outside, join(film, "beat", "more"));
          },
          { composition: "more/index.html" },
        ),
      /^Error: beat\/more is a link that leads outside the film, so framevise copies nothing of it/,
    );
  });

  test("a project folder that is itself one refuses the copy", () => {
    assert.throws(
      () =>
        copied(({ film, outside }) => {
          rmSync(join(film, "beat"), { recursive: true });
          symlinkSync(outside, join(film, "beat"));
        }),
      /^Error: beat is a link that leads outside the film, so framevise copies nothing through it/,
    );
  });

  test("a hard link, which cannot be told from a file outside", () => {
    const copy = copied(({ film, outside }) =>
      linkSync(join(outside, "secret.txt"), join(film, "beat", "same.txt")),
    );
    assert.equal(
      copy.said,
      "beat/same.txt has other hard links, so it is left out of the page's copy: " +
        "replace it with a copy",
    );
  });

  test("the hard links of a node_modules are one sentence, which mends the folder", () => {
    const copy = copied(({ film, outside }) => {
      mkdirSync(join(film, "beat", "node_modules", "pkg"), { recursive: true });
      for (const name of ["a.css", "b.css"]) {
        linkSync(join(outside, "secret.txt"), join(film, "beat", "node_modules", "pkg", name));
      }
    });
    assert.equal(
      copy.said,
      "beat/node_modules holds files with other hard links, so they are left out of the page's " +
        "copy: to mend them all, copy the folder with `cp -R` and put the copy in its place",
    );
  });

  test("more than three things left out are counted", () => {
    const copy = copied(({ film }) => {
      for (const name of ["a", "b", "c", "d", "e"]) symlinkSync("gone", join(film, "beat", name));
    });
    assert.match(copy.said ?? "", /leads nowhere.*; and 2 more$/);
  });

  test("links that lead back to a folder that holds them", () => {
    for (const target of ["..", "."]) {
      const copy = copied(({ film }) => symlinkSync(target, join(film, "beat", "back")));
      assert.match(copy.said ?? "", /^beat\/back leads back to a folder that holds it/, target);
      assert.equal(copy.has("back"), false, target);
    }
  });
});

describe("a link swapped in between the judging of a name and its opening", () => {
  /** Copies a film whose `beat/data/a.txt` `swap` changes just as it is about to be opened. */
  function swapped(swap: (beat: string, outside: string) => void) {
    let done = false;
    const copy = copied(
      ({ film }) => {
        mkdirSync(join(film, "beat", "data"));
        writeFileSync(join(film, "beat", "data", "a.txt"), MARK);
        writeFileSync(join(film, "..", "outside", "a.txt"), SECRET);
      },
      {
        opening: (path, { film, outside }) => {
          if (done || !path.endsWith("a.txt")) return;
          done = true;
          swap(join(film, "beat"), outside);
        },
      },
    );
    assert.ok(done);
    assert.match(copy.said ?? "", /^beat\/data\/a\.txt could not be read as the file it was/);
    assert.equal(copy.has("data/a.txt"), false);
  }

  test("the file, for a link to a file outside", () => {
    swapped((beat, outside) => {
      rmSync(join(beat, "data", "a.txt"));
      symlinkSync(join(outside, "a.txt"), join(beat, "data", "a.txt"));
    });
  });

  test("its folder, for a link to a folder outside", () => {
    swapped((beat, outside) => {
      renameSync(join(beat, "data"), join(beat, "was"));
      symlinkSync(outside, join(beat, "data"));
    });
  });

  test("the file, for a hard link to a file outside", () => {
    swapped((beat, outside) => {
      rmSync(join(beat, "data", "a.txt"));
      linkSync(join(outside, "a.txt"), join(beat, "data", "a.txt"));
    });
  });

  test("the film folder, for another, refuses the copy", () => {
    assert.throws(
      () =>
        copied(() => {}, {
          opening: (_path, { film }) => {
            renameSync(film, `${film}-was`);
            mkdirSync(join(film, "beat", "comps"), { recursive: true });
          },
        }),
      /^Error: the film folder is not the one this command began with/,
    );
  });
});

describe("what lies inside the film is still copied", () => {
  const inFilm = ({ film }: Film) => {
    mkdirSync(join(film, "shared"));
    writeFileSync(join(film, "shared", "a.txt"), MARK);
    symlinkSync("../shared", join(film, "beat", "lib"));
    symlinkSync("../shared/a.txt", join(film, "beat", "a.txt"));
  };

  test("relative links to a folder and a file of the film, outside the project", async () => {
    assert.match(await drawn(inFilm), /secret=0 mark=2/);
  });

  test("a film reached through a link", async () => {
    assert.match(await drawn(inFilm, SPY, "a link"), /secret=0 mark=2/);
  });

  test("version control and Python's environment are not, and nothing is said of them", () => {
    const copy = copied(({ film, outside }) => {
      for (const dir of [".git", join(".venv", "bin"), join("node_modules", ".pnpm")]) {
        mkdirSync(join(film, "beat", dir), { recursive: true });
      }
      linkSync(join(outside, "secret.txt"), join(film, "beat", ".git", "object"));
      symlinkSync(join(outside, "secret.txt"), join(film, "beat", ".venv", "bin", "python"));
      writeFileSync(join(film, "beat", "node_modules", ".pnpm", "a.js"), MARK);
    });
    assert.equal(copy.said, undefined);
    assert.equal(copy.has(".git"), false);
    assert.equal(copy.has(".venv"), false);
    assert.equal(copy.marks, 1);
  });
});

describe("what a copy reads is limited", () => {
  test("a page over 16 MiB is refused", async () => {
    const why = await drawn(({ film }) => {
      truncateSync(join(film, "beat", "comps", "index.html"), 17 * 2 ** 20);
    });
    assert.match(why, /comps\/index\.html is larger than 16 MiB/);
  });

  test("an element list over 64 MiB is refused", async () => {
    // The list is the last argument; a sparse file takes no room.
    const stub =
      'for last; do :; done; dd if=/dev/null of="$last" bs=1 count=0 seek=70000000 2>/dev/null';
    const why = await drawn(() => {}, stub);
    assert.match(why, /element list is larger than 64 MiB/);
  });
});

describe("the renderer keeps no history of a film", () => {
  test("a page is drawn with its history in the copy's scratch folder", async () => {
    const why = await drawn(() => {}, 'echo "history=$HYPERFRAMES_HISTORY_ROOT" >&2; exit 1');
    assert.match(why, /history=.*\/fv-page-[^/]+\/history\)/);
  });
});
