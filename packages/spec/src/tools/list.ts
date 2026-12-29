/**
 * The one list of what films need and framevise does not ship. Commands, versions and sizes were
 * read from the makers' and the package managers' own pages on 29 December 2026.
 */
import type { ToolEntry, ToolPart } from "./tools.ts";

const part = (name: string, version: string, licence: string, site: string): ToolPart => ({
  ...{ name, version, licence, site },
});

/** The libraries that the skills of new films draw with, at the versions they were tried with. */
const LIBRARIES: readonly ToolPart[] = [
  part("three", "0.188.0", "MIT", "https://threejs.org/"),
  part("pixi.js", "8.24.0", "MIT", "https://pixijs.com/"),
  part("animejs", "5.1.0", "MIT", "https://animejs.com/"),
  part("opentype.js", "2.0.2", "MIT", "https://github.com/opentypejs/opentype.js"),
  part("@dimforge/rapier2d-deterministic-compat", "0.21.0", "Apache-2.0", "https://rapier.rs/"),
  part("@lottiefiles/dotlottie-web", "0.85.0", "MIT", "https://docs.lottiefiles.com/"),
];

/** They are kept once: no links and no scripts, so that the folder can be copied as it is. */
const LIBRARY_COMMAND = {
  steps: [
    [
      ...["npm", "install", "--prefix", "{libraries}", "--save-exact", "--no-bin-links"],
      ...["--ignore-scripts", "--no-audit", "--no-fund"],
      ...LIBRARIES.map((l) => `${l.name}@${l.version}`),
    ],
  ],
  button: true as const,
  size: "About 130 MB, kept once in framevise's folder.",
  where: "Each new video gets its own copy.",
};

const uv = (...words: string[]) => ["uv", ...words];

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
    licence: "GPL-3.0-or-later, as Homebrew builds it",
    site: "https://ffmpeg.org/",
    darwin: { steps: [["brew", "install", "ffmpeg"]], button: true },
    linux: { steps: [["sudo", "apt", "install", "ffmpeg"]], where: "Ubuntu and Debian." },
    detect: { programs: ["ffmpeg"], args: ["-version"], version: "version (\\S+)" },
  },
  {
    id: "film-tools",
    name: "Film tools",
    does: "Small libraries that a video's pages draw with, such as three.js for 3D.",
    need: "used",
    licence: "MIT, and Apache-2.0 for rapier",
    site: "https://www.npmjs.com/",
    parts: LIBRARIES,
    darwin: LIBRARY_COMMAND,
    linux: LIBRARY_COMMAND,
    fresh: "{libraries}",
    detect: { packages: "{libraries}" },
  },
  {
    id: "voices",
    name: "Voices",
    does: "A free voice, Kokoro, that speaks your lines in English on this computer.",
    need: "voice",
    licence: "Apache-2.0 models; the Python packages have their own",
    site: "https://huggingface.co/hexgrad/Kokoro-82M",
    darwin: {
      steps: [
        uv("sync", "--project", "{audio}", "--inexact", "--group", "speaking"),
        uv("run", "--project", "{audio}", "fetch-models", "speaking"),
        uv("run", "--project", "{audio}", "fetch-models", "aligning"),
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
    id: "uv",
    name: "uv",
    does: "It runs framevise's audio tools, which mix the sound of every film.",
    need: "needed",
    licence: "Apache-2.0 or MIT",
    site: "https://docs.astral.sh/uv/",
    onlyWhenMissing: true,
    darwin: { steps: [["brew", "install", "uv"]], button: true },
    linux: { steps: [], copy: "curl -LsSf https://astral.sh/uv/install.sh | sh" },
    detect: { programs: ["uv"], args: ["--version"], version: "uv (\\S+)" },
  },
  {
    id: "node",
    name: "Node",
    does: "It runs npm and the renderer of the films that HyperFrames draws.",
    need: "needed",
    licence: "MIT",
    site: "https://nodejs.org/",
    onlyWhenMissing: true,
    darwin: { steps: [["brew", "install", "node"]], button: true },
    detect: { programs: ["node"], args: ["--version"], version: "v(\\d\\S*)" },
  },
];
