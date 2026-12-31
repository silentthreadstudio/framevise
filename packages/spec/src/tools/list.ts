/**
 * The one list of what films need and framevise does not ship. Versions, addresses, sizes and sums
 * were read from the makers' own pages on 30 December 2026. Google publishes no sum for its
 * browser: that one is of the file as it came from them that day.
 */
import { DEFAULT_HYPERFRAMES_VERSION, DEFAULT_PAGE_VERSION } from "../runners.ts";
import { LIBRARIES, LIBRARY_FILES } from "./libraries.ts";
import { installCommand, type ToolEntry, type ToolSystem } from "./tools.ts";

const RIEDL = "https://ffmpeg.martin-riedl.de/download/macos/arm64/1795207104_9.1";
const UV = "0.11.12";
/** The browser that draws pages of `DEFAULT_PAGE_VERSION`. */
const CHROME = "158.0.8127.107";

const OWN_FOLDER = "It goes into framevise's own folder.";

/** They are kept once: no links and no scripts, so that the folder can be copied as it is. */
const LIBRARY_SYSTEM: ToolSystem = {
  fetch: {
    by: "npm, where their makers publish them",
    site: "https://www.npmjs.com/",
    files: LIBRARY_FILES,
  },
  steps: [],
  copy: [
    [
      ...["npm", "install", "--prefix", "{libraries}", "--save-exact", "--no-bin-links"],
      ...["--ignore-scripts", "--no-audit", "--no-fund"],
      ...LIBRARIES.map((l) => `${l.name}@${l.version}`),
    ],
  ],
  button: true,
  size: "36 MB to fetch, about 130 MB on disk, kept once in framevise's folder.",
  where: "Each new video gets its own copy.",
};

const uv = (...words: string[]) => ["uv", ...words];

/**
 * Brings the audio tools' packages to what their lock file names, with the sums it holds. It leaves
 * the packages of the voice alone, and pytest out, which only framevise's own tests need.
 */
const sync = (...more: string[]) =>
  uv("sync", "--project", "{audio}", "--inexact", "--frozen", "--no-dev", ...more);

/** The models of the local voice, as `workers/audio/fv_audio/models.py` pins them; a test holds it. */
const KOKORO = "{models}/mlx-community--Kokoro-82M-bf16/a71e4d38b236d968966a2002c4c895dbd12b1c3c";
const ALIGNER =
  "{models}/mlx-community--Qwen3-ForcedAligner-0.6B-8bit/0e1a68e91d815300c7c9754b2a7639378b23db15";
const PACKAGES = "{audio}/.venv/lib/*/site-packages";

export const TOOLS: readonly ToolEntry[] = [
  {
    id: "ffmpeg",
    name: "ffmpeg",
    does: "It joins the pictures and the sound into one video file.",
    need: "needed",
    licence: "GPL-3.0-or-later",
    site: "https://ffmpeg.org/",
    darwin: {
      fetch: {
        by: "Martin Riedl, who builds it for Macs",
        site: "https://ffmpeg.martin-riedl.de/",
        files: [
          {
            name: "ffmpeg 9.1",
            url: `${RIEDL}/ffmpeg.zip`,
            sum: "sha256-1f66e9a690a7f1c9e60b012379f8869c11818d1797f45b21dbb2f2564ba61ae1",
            bytes: 28_623_086,
          },
          {
            name: "ffprobe 9.1",
            url: `${RIEDL}/ffprobe.zip`,
            sum: "sha256-6ef2df5f575042923a28537ab37adf936f28bf3e7b85de23a1447ed447ec1dbd",
            bytes: 28_541_295,
          },
        ],
        tries: [
          ["ffmpeg", "-version"],
          ["ffprobe", "-version"],
        ],
        arch: "arm64",
      },
      steps: [],
      copy: [["brew", "install", "ffmpeg"]],
      button: true,
      size: "57 MB to fetch, 127 MB on disk.",
      where:
        "ffmpeg.org has no build for Apple chips: this one is Martin Riedl's " +
        `(ffmpeg.martin-riedl.de), under the GPL. ${OWN_FOLDER}`,
    },
    linux: { steps: [["sudo", "apt", "install", "ffmpeg"]], where: "Ubuntu and Debian." },
    detect: {
      programs: ["ffmpeg"],
      args: ["-version"],
      version: "version (\\d+(?:\\.\\d+)*|\\S+)",
      also: ["ffprobe"],
    },
  },
  {
    id: "browser",
    name: "Headless Chrome",
    does: "It draws every picture of a video, without a window.",
    need: "needed",
    licence: "Google Chrome's terms of service",
    site: "https://googlechromelabs.github.io/chrome-for-testing/",
    darwin: {
      fetch: {
        by: "Google",
        site: "https://googlechromelabs.github.io/chrome-for-testing/",
        files: [
          {
            name: `Chrome Headless Shell ${CHROME}`,
            url: `https://storage.googleapis.com/chrome-for-testing-public/${CHROME}/mac-arm64/chrome-headless-shell-mac-arm64.zip`,
            sum: "sha256-9ab7c86e4bee7ad5d0d6ae4eb7f23ebf82392cb404ed1e92664095bd152265e7",
            bytes: 105_065_585,
            to: CHROME,
          },
        ],
        tries: [[`${CHROME}/chrome-headless-shell-mac-arm64/chrome-headless-shell`, "--version"]],
        arch: "arm64",
      },
      steps: [],
      copy: installCommand("browser"),
      button: true,
      size: "105 MB to fetch, 205 MB on disk.",
      where: `Exactly this version, since another one draws other pictures. ${OWN_FOLDER} Your own Chrome is not touched.`,
      arch: "arm64",
    },
    linux: { steps: [["npx", `hyperframes@${DEFAULT_HYPERFRAMES_VERSION}`, "browser", "ensure"]] },
    detect: { draws: DEFAULT_PAGE_VERSION },
  },
  {
    id: "uv",
    name: "uv",
    does: "It runs framevise's audio tools, which mix the sound of every film, and brings their Python.",
    need: "needed",
    licence: "Apache-2.0 or MIT; Python and its packages have their own",
    site: "https://docs.astral.sh/uv/",
    onlyWhenMissing: true,
    darwin: {
      fetch: {
        by: "Astral, its maker",
        site: "https://github.com/astral-sh/uv/releases",
        files: [
          {
            name: `uv ${UV}`,
            url: `https://github.com/astral-sh/uv/releases/download/${UV}/uv-aarch64-apple-darwin.tar.gz`,
            sum: "sha256-bb7c6ef869ec00cd1452f4884acf23d00b153c356ba9197ae99a1bc1ceadb7f3",
            bytes: 20_762_464,
            strip: 1,
          },
        ],
        tries: [["uv", "--version"]],
        after: "uv then fetches Python 3.12 from Astral, and numpy and scipy from pypi.org: 51 MB.",
        arch: "arm64",
      },
      steps: [sync()],
      copy: installCommand("uv"),
      button: true,
      size: "72 MB to fetch with Python, numpy and scipy, about 200 MB on disk.",
      where: `It comes from Astral, its packages from pypi.org. ${OWN_FOLDER}`,
    },
    linux: {
      steps: [],
      copy: `curl -LsSf https://astral.sh/uv/install.sh | sh && ~/.local/bin/uv ${sync().slice(1).join(" ")}`,
    },
    detect: { programs: ["uv"], args: ["--version"], version: "uv (\\S+)", python: "{audio}" },
  },
  {
    id: "film-tools",
    name: "Film tools",
    does: "Small libraries that a video's pages draw with, such as three.js for 3D.",
    need: "used",
    licence: "MIT, and Apache-2.0 for rapier",
    site: "https://www.npmjs.com/",
    parts: LIBRARIES,
    darwin: LIBRARY_SYSTEM,
    linux: LIBRARY_SYSTEM,
    detect: { packages: "{libraries}" },
  },
  {
    id: "voices",
    name: "Voices",
    does: "A free voice, Kokoro, that speaks your lines in English on this computer.",
    need: "voice",
    licence: "Apache-2.0 models; the Python packages have their own",
    site: "https://huggingface.co/hexgrad/Kokoro-82M",
    by: "hexgrad, who makes Kokoro",
    darwin: {
      steps: [
        sync("--group", "speaking"),
        uv("run", "--no-sync", "--project", "{audio}", "fetch-models", "speaking"),
        uv("run", "--no-sync", "--project", "{audio}", "fetch-models", "aligning"),
      ],
      button: true,
      size: "About 1.8 GB: two models (342 MB and 1,277 MB) and about 140 MB of Python packages.",
      arch: "arm64",
      where: "Apple silicon with macOS 15 or later.",
    },
    detect: {
      files: [
        ...["mlx_audio", "misaki", "spacy", "num2words", "en_core_web_sm"].map(
          (name) => `${PACKAGES}/${name}`,
        ),
        `${KOKORO}/config.json`,
        `${KOKORO}/kokoro-v1_0.safetensors`,
        `${KOKORO}/voices/af_heart.safetensors`,
        `${ALIGNER}/config.json`,
        `${ALIGNER}/model.safetensors`,
      ],
      python: "{audio}",
    },
  },
  {
    id: "blender",
    name: "Blender",
    does: "A free 3D program that is good for making and animating your own 3D objects and scenes.",
    need: "used",
    licence: "GPL",
    site: "https://www.blender.org/",
    darwin: {
      steps: [["brew", "install", "--cask", "blender"]],
      button: true,
      size: "About 360 MB to download (Apple silicon).",
      where: "framevise does not run it yet.",
      arch: "arm64",
    },
    linux: {
      steps: [["sudo", "snap", "install", "blender", "--classic"]],
      where: "framevise does not run it yet.",
    },
    detect: {
      programs: ["blender", "/Applications/Blender.app/Contents/MacOS/Blender"],
      args: ["--version"],
      version: "Blender (\\d+(?:\\.\\d+)+)",
    },
  },
  {
    id: "node",
    name: "Node",
    does: "It runs the renderer of older films, the ones that HyperFrames draws.",
    need: "used",
    licence: "MIT",
    site: "https://nodejs.org/",
    onlyWhenMissing: true,
    darwin: { steps: [["brew", "install", "node"]], button: true },
    detect: { programs: ["node"], args: ["--version"], version: "v(\\d\\S*)" },
  },
];
