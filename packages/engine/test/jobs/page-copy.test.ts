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
import { copyProject } from "../../src/jobs/page-copy.ts";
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
    const copies = pageCopies(
      () => ({ project: join(film, "beat"), composition: "comps/index.html", frame: 0 }),
      { version: "x", fps: 30 },
      () => ["sh", "-c", stub, "sh"],
    );
    const [copy] = await copies("text", [0]);
    return copy && "why" in copy ? copy.why : "";
  } finally {
    tmp.cleanup();
  }
}

/** The one sentence that refuses `name` for leading out of the film. */
const leadsOut = (name: string) =>
  new RegExp(
    `\\(${name} is a link that leads outside the film, so framevise copies nothing through ` +
      "it: remove the link, or put a copy of what it leads to in its place\\)$",
  );

describe("a link that leads out of the film refuses the copy, by its name", () => {
  test("a link to a file", async () => {
    const why = await drawn(({ film, outside }) => {
      symlinkSync(join(outside, "secret.txt"), join(film, "beat", "notes.txt"));
    });
    assert.match(why, leadsOut("beat/notes\\.txt"));
  });

  test("a link to a folder", async () => {
    const why = await drawn(({ film, outside }) => {
      symlinkSync(outside, join(film, "beat", "assets"));
    });
    assert.match(why, leadsOut("beat/assets"));
  });

  test("a link inside a linked folder of the film", async () => {
    const why = await drawn(({ film, outside }) => {
      mkdirSync(join(film, "shared"));
      symlinkSync(join(outside, "secret.txt"), join(film, "shared", "s.txt"));
      symlinkSync("../shared", join(film, "beat", "lib"));
    });
    assert.match(why, leadsOut("beat/lib/s\\.txt"));
  });

  test("a chain of links that ends outside", async () => {
    const why = await drawn(({ film, outside }) => {
      symlinkSync(join(outside, "secret.txt"), join(film, "far"));
      symlinkSync("../far", join(film, "beat", "near"));
    });
    assert.match(why, leadsOut("beat/near"));
  });

  test("a relative link that climbs out", async () => {
    const why = await drawn(({ film }) => {
      symlinkSync("../../outside/secret.txt", join(film, "beat", "up.txt"));
    });
    assert.match(why, leadsOut("beat/up\\.txt"));
  });

  test("a project folder that is itself a link out of the film", async () => {
    const why = await drawn(({ film, outside }) => {
      mkdirSync(join(outside, "comps"));
      writeFileSync(join(outside, "comps", "index.html"), SECRET);
      symlinkSync(join(outside, "comps"), join(film, "beat", "more"));
    });
    assert.match(why, leadsOut("beat/more"));
  });

  test("a hard link, which cannot be told from a file outside, is refused too", async () => {
    const why = await drawn(({ film, outside }) => {
      linkSync(join(outside, "secret.txt"), join(film, "beat", "same.txt"));
    });
    assert.match(why, /\(beat\/same\.txt has other hard links; replace it with a copy\)$/);
  });
});

/** Every file under `dir`, links not followed, as text. */
function texts(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = join(dir, e.name);
    if (e.isDirectory()) return texts(path);
    return e.isFile() ? [readFileSync(path, "utf8")] : [];
  });
}

describe("a link swapped in between the judging of a name and its opening", () => {
  /** Copies a film whose `beat/data/a.txt` `swap` changes just as it is about to be opened. */
  function swapped(swap: (beat: string, outside: string) => void) {
    const tmp = scratch("fv-copy-swap-");
    try {
      const film = join(tmp.dir, "film");
      const beat = join(film, "beat");
      const outside = join(tmp.dir, "outside");
      const held = join(tmp.dir, "held");
      for (const dir of [join(beat, "data"), outside, held]) mkdirSync(dir, { recursive: true });
      writeFileSync(join(film, "film.json"), "{}");
      writeFileSync(join(beat, "data", "a.txt"), MARK);
      writeFileSync(join(outside, "a.txt"), SECRET);
      let done = false;
      assert.throws(
        () =>
          copyProject(beat, join(held, "project"), realpathSync.native(held), (path) => {
            if (done || !path.endsWith("a.txt")) return;
            done = true;
            swap(realpathSync.native(beat), outside);
          }),
        /^Error: data\/a\.txt could not be read as the file it was|^Error: beat\/data\/a\.txt could/,
      );
      assert.ok(done);
      assert.deepEqual(
        texts(held).filter((text) => text.includes(SECRET)),
        [],
      );
    } finally {
      tmp.cleanup();
    }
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

  test("a film under a folder that is itself a link, as /tmp is on a Mac", async () => {
    const tmp = scratch("fv-copy-real-");
    // The scratch folder's own path goes through a link on a Mac; elsewhere this asks no more.
    assert.ok(realpathSync.native(tmp.dir));
    tmp.cleanup();
    assert.match(await drawn(inFilm), /mark=2/);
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
