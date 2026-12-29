/** Invented films and tools, answered to the app in the engine's place: nothing here installs. */

/** A small drawing for a film: its ground, a shape of its own and its initial. */
const art = (w, h, ground, one, two, kind) => {
  const s = Math.min(w, h);
  const cx = w * 0.56;
  const cy = h * 0.54;
  const shapes = {
    kite: `<path d="M${cx} ${cy - s * 0.34}l${s * 0.22} ${s * 0.26}-${s * 0.22} ${s * 0.3}-${s * 0.22}-${s * 0.3}Z" fill="${one}"/><path d="M${cx} ${cy + s * 0.22}q${s * 0.12} ${s * 0.1}-${s * 0.04} ${s * 0.2}" stroke="${two}" stroke-width="${s * 0.015}" fill="none"/>`,
    boat: `<path d="M${cx - s * 0.3} ${cy}h${s * 0.6}l-${s * 0.12} ${s * 0.14}h-${s * 0.36}Z" fill="${one}"/><path d="M${cx - s * 0.14} ${cy}l${s * 0.14}-${s * 0.28} ${s * 0.14} ${s * 0.28}Z" fill="${two}"/>`,
    pool: `<circle cx="${cx}" cy="${cy}" r="${s * 0.26}" fill="${one}"/><circle cx="${cx}" cy="${cy}" r="${s * 0.15}" fill="${two}"/>`,
    bars: [0.16, 0.3, 0.44]
      .map(
        (v, i) =>
          `<rect x="${cx - s * 0.3 + i * s * 0.22}" y="${cy + s * 0.22 - s * v}" width="${s * 0.14}" height="${s * v}" rx="${s * 0.02}" fill="${i === 2 ? two : one}"/>`,
      )
      .join(""),
  };
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><rect width="${w}" height="${h}" fill="${ground}"/>${shapes[kind]}</svg>`;
};

const PICTURES = {
  kite: [900, 1600, "#0ff356", "#063d1c", "#f4ffe0", "kite"],
  "paper-boat": [1600, 900, "#efc75e", "#203c9c", "#fbf0d8", "boat"],
  "deep-end": [1600, 900, "#9fd8dc", "#14506a", "#f4f1ea", "pool"],
  medio: [1200, 1200, "#b97a56", "#f6e3c8", "#c4452d", "pool"],
  stuck: [1600, 900, "#e7e2d8", "#3f3c38", "#e2603c", "bars"],
  post: [1600, 900, "#1d2d48", "#f4b545", "#f4f1ea", "bars"],
  loaf: [1600, 900, "#2a1a12", "#ff9a3c", "#f5dcc0", "boat"],
};

const film = (slug, title, stage, state, more = {}) => ({
  ...{ film: slug, title, mode: "film", stage, job: null },
  gate: state === "waiting" ? { gate_id: `${slug}.${stage}`, stage, status: "pending" } : null,
  approvals: { done: 0, of: 6, now: stage, steps: [] },
  steps: true,
  ...(state === "making"
    ? { job: { id: "j", kind: "page-film", status: "running", progress: 0.3 } }
    : {}),
  ...(state === "stopped" ? { away: true } : {}),
  ...more,
});

const LONG = "A very long name about how the post office finds a house with no number on it";
const ONE = film("kite", "Kite", "cut", "waiting");
const THREE = [
  ONE,
  film("paper-boat", "Paper boat", "moment", "waiting"),
  film("deep-end", "The Deep End", "looks", "making"),
];
const MANY = [
  ...THREE,
  film("medio", "Medio", null, "done"),
  film("stuck", "Stuck", "plan", "stopped"),
  film("post", LONG, "explore", "team"),
];
const THIRTY = [
  ...MANY,
  ...Array.from({ length: 24 }, (_, i) => film(`loaf-${i + 1}`, `Loaf ${i + 1}`, null, "done")),
];
const GONE = [
  {
    name: "old-bread",
    why: "Its folder is gone. Move it back, or take it off the list with framevise forget.",
  },
];

const SAYS = {
  kite: ["A website builder that starts from your mess.", "42 seconds", "9x16"],
  "paper-boat": ["One number, and a boat that carries it home.", "30 seconds", "16x9"],
  "deep-end": ["Why the deep end of a pool looks closer than it is.", "60 seconds", "16x9"],
  medio: ["The middle of a city, in minutes.", "20 seconds", "1x1"],
  stuck: ["What happens to a letter with no stamp.", "45 seconds", "16x9"],
  post: ["How a parcel finds its way.", "90 seconds", "16x9"],
};

const detail = (slug, sketches) => {
  const base = slug.startsWith("loaf") ? "loaf" : slug;
  const [say, length, format] = SAYS[slug] ?? [
    "A loaf that takes thirty hours.",
    "60 seconds",
    "16x9",
  ];
  const [w, h] = PICTURES[base] ?? PICTURES.loaf;
  const pictures = sketches
    ? ["Beginning", "The middle", "End"].map((title, i) => ({ title, file: `pic-${i}.svg` }))
    : [{ title: "One", file: "pic.svg" }];
  return {
    ...{ film: slug, mode: "film", stage: "intent", steps: true },
    gates: [
      {
        gate: { gate_id: `${slug}.intent`, stage: "intent", status: "pending" },
        submission: {
          files: pictures.map(({ file }) => ({ path: file, kind: "image", bytes: 10 })),
          truncated: false,
          shown: {
            round: 1,
            media: pictures.map(({ file }) => ({ path: file, w, h })),
            sheet: {
              say,
              title: slug,
              format,
              rows: [{ name: "Length", value: length }],
              pictures,
            },
          },
        },
      },
    ],
    decisions: [],
    notes: [],
    jobs: [],
  };
};

const tool = (id, name, does, need, state, more = {}) => ({
  ...{ id, name, does, need, state, licence: "MIT" },
  ...more,
});
const FFMPEG = {
  licence: "GPL-3.0-or-later, as Homebrew builds it",
  site: "https://ffmpeg.org/",
  command: "brew install ffmpeg",
  install: { runs: "brew install ffmpeg" },
};
const NPM =
  "npm install --prefix '/Users/you/Library/Application Support/framevise/libraries' --save-exact --no-bin-links --ignore-scripts --no-audit --no-fund three@0.188.0 pixi.js@8.24.0 animejs@5.1.0";
const PARTS = [
  ["three", "0.188.0"],
  ["pixi.js", "8.24.0"],
  ["animejs", "5.1.0"],
  ["opentype.js", "2.0.2"],
  ["rapier2d", "0.21.0"],
  ["dotlottie-web", "0.85.0"],
].map(([name, version]) => ({ name, version, licence: "MIT", site: "https://example.org/" }));
const OUTPUT = [
  "$ brew install ffmpeg",
  "==> Fetching downloads for: ffmpeg",
  "==> Fetching dependencies for ffmpeg: dav1d, lame, libvmaf, libvpx, opus, x264, x265",
  "==> Downloading https://ghcr.io/v2/homebrew/core/ffmpeg/blobs/sha256:7c1e",
  "==> Installing ffmpeg dependency: dav1d",
  "==> Pouring dav1d--1.5.1.arm64_sequoia.bottle.tar.gz",
  "==> Installing ffmpeg dependency: x264",
  "==> Pouring x264--r3222.arm64_sequoia.bottle.tar.gz",
  "==> Installing ffmpeg",
];

/** The tools as they stand in one situation. */
const tools = (what) => {
  const ready = (version) => ({ state: "ready", version, install: undefined });
  const all = [
    tool(
      "ffmpeg",
      "ffmpeg",
      "It joins the pictures and the sound into one video file.",
      "needed",
      "missing",
      FFMPEG,
    ),
    tool(
      "film-tools",
      "Film tools",
      "Small libraries that a video's pages draw with, such as three.js for 3D.",
      "used",
      "ready",
      {
        ...{
          site: "https://www.npmjs.com/",
          parts: PARTS,
          command: NPM,
          size: "About 130 MB, kept once in framevise's folder.",
        },
      },
    ),
    tool(
      "voices",
      "Voices",
      "A free voice, Kokoro, that speaks your lines in English on this computer.",
      "voice",
      "missing",
      {
        licence: "Apache-2.0 models; the Python packages have their own",
        site: "https://huggingface.co/hexgrad/Kokoro-82M",
        command:
          "uv sync --project /x/workers/audio --inexact --group speaking && uv run --project /x/workers/audio fetch-models speaking && uv run --project /x/workers/audio fetch-models aligning",
        size: "About 1.8 GB: two models (342 MB and 1,277 MB) and about 140 MB of Python packages.",
        where: "Apple silicon with macOS 15 or later.",
      },
    ),
    tool(
      "blender",
      "Blender",
      "A free 3D program that is good for making and animating your own 3D objects and scenes.",
      "used",
      "ready",
      {
        licence: "GPL",
        site: "https://www.blender.org/",
        version: "5.3.1",
        where: "framevise does not run it yet.",
      },
    ),
  ];
  all[2].install = { runs: all[2].command };
  const [ffmpeg, libs] = all;
  const set = (one, more) => Object.assign(one, more);
  if (what === "all-there") {
    set(ffmpeg, ready("9.1"));
    set(all[2], ready(undefined));
    delete all[2].version;
  }
  if (what === "several") {
    set(libs, { state: "missing", install: { runs: NPM } });
    set(all[3], {
      state: "missing",
      version: undefined,
      command: "brew install --cask blender",
      install: { runs: "brew install --cask blender" },
    });
    all.push(
      tool(
        "uv",
        "uv",
        "It runs framevise's audio tools, which mix the sound of every film.",
        "needed",
        "missing",
        {
          licence: "Apache-2.0 or MIT",
          site: "https://docs.astral.sh/uv/",
          command: "brew install uv",
          install: { runs: "brew install uv" },
          onlyWhenMissing: true,
        },
      ),
    );
  }
  if (what === "film-tools") set(libs, { state: "missing", install: { runs: NPM } });
  if (what === "installing")
    set(ffmpeg, { state: "installing", install: undefined, output: OUTPUT });
  if (what === "done")
    set(ffmpeg, {
      ...ready("9.1"),
      output: [
        ...OUTPUT,
        "==> Pouring ffmpeg--9.1.arm64_sequoia.bottle.tar.gz",
        "/opt/homebrew/Cellar/ffmpeg/9.1: 286 files, 55MB",
      ],
    });
  if (what === "failed") {
    set(ffmpeg, {
      state: "failed",
      why: "“brew install ffmpeg” ended with code 1.",
      output: [
        ...OUTPUT,
        "curl: (6) Could not resolve host: ghcr.io",
        "Error: ffmpeg: Failed to download resource",
      ],
    });
  }
  if (what === "stopped")
    set(ffmpeg, { why: "You stopped it before it finished.", output: OUTPUT });
  if (what === "no-brew") {
    set(ffmpeg, {
      install: undefined,
      blocked:
        "Homebrew (brew.sh) is not on this computer, so framevise cannot install this. Install that first, or get the tool from its makers.",
    });
  }
  return all.map((one) => JSON.parse(JSON.stringify(one)));
};

module.exports = { art, PICTURES, ONE, THREE, MANY, THIRTY, GONE, detail, tools };
