/**
 * A made-up lab in the hash map's layout, small enough to import in every run: two beats, four
 * words, two manifest lines, each effect shape the builders used (a beat file, a lab-repo sound, a
 * synth recipe, a score placeholder) and one animation line that selects by visible text. It is
 * written into a temp folder per test; nothing in it comes from the private lab.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

/** Where the made-up selector sits: the file in the film, and its line. */
export const SELECTOR = { file: "beats/b1-open/assets/anim.js", line: 3 };

const EDL = `# Mini map: edit decision list

Built for a test. 30 fps, 90 frames = 3.000 s, in 16:9, 9:16 and 1:1.

## Picture (identical cut in all three formats)

| # | Beat | Film in | Film out | Frames | Source |
|---|---|---|---|---|---|
| 1 | b1-open | 0.000 [0] | 1.000 [30] | 30 | \`beats/b1-open/renders/b1-open-<format>.mp4\` 0-30 |
| 2 | b2-turn | 1.000 [30] | 3.000 [90] | 60 | \`beats/b2-turn/renders/b2-turn-<format>.mp4\` 0-60 |

## Audio

Chain: a voice bus (3:1 RMS compressor, 5/120 ms, with makeup), then master gain to -16 LUFS with a 4x-oversampled look-ahead limiter at -2.3 dBTP on the PCM.

### Voice

The voice bus is gated to zero over 2.5-2.9 s.

| Beat | Take slice (s) | Film in | Film out | Offset (film - take) |
|---|---|---|---|---|
| b1-open | 0.000-0.800 | 0.100 | 0.900 | +0.100 |
| b2-turn | 0.800-2.000 | 1.200 | 2.400 | +0.400 |

### Trigger words against the picture

| Beat | Trigger | Picture cue (film s) | Word in the mix (film s) | Error (ms) |
|---|---|---|---|---|
| b1-open | queue | 0.400 | 0.400 | +0 |
| b2-turn | coat | 1.533 | 1.500 | +33 |
| b2-turn | coat ends | 1.900 | 1.900 | +0 |
| b2-turn | voice ends | 2.400 | 2.400 | +0 |

### Music

\`music/track.wav\` from film 0.000, ducked -4 dB under every voiced span (250 ms down, 500 ms back up, raised cosine).
`;

const WORDS = [
  { id: "w0", text: "There's", start: 0, end: 0.2 },
  { id: "w1", text: "a", start: 0.2, end: 0.3 },
  { id: "w2", text: "queue", start: 0.3, end: 0.6 },
  { id: "w3", text: "coat,", start: 1.1, end: 1.5 },
];

const ANIM = `// the beat's animation
const q = (k) => document.querySelector(\`[data-k="\${k}"]\`);
const tks = [...svg.querySelectorAll('text')].filter((t) => t.textContent === 'No.');
document.querySelector('text').textContent = 'No.';
`;

export interface MiniLab {
  /** The made-up lab repo's root (holds \`projects/lab/\` sounds). */
  root: string;
  /** The hash map folder: \`<root>/projects/hashmap\`. */
  lab: string;
}

/** Writes the made-up lab under `root` and returns its paths. */
export function writeMiniLab(root: string): MiniLab {
  const lab = join(root, "projects", "hashmap");
  const put = (path: string, body: string | object) => {
    const abs = join(lab, path);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, typeof body === "string" ? body : JSON.stringify(body));
  };
  put("film/edl.md", EDL);
  put("narration/E-words.json", WORDS);
  put("narration/E-local.mp3", "not really an mp3");
  put("narration/script.md", "There's a queue. A coat.");
  put(
    "narration/E-variants/log.jsonl",
    `${JSON.stringify({ step: "align-E-local", aligner: "forced-aligner-test" })}\n`,
  );
  put("treatment.md", "# Treatment");
  put("stylesheet.md", "# Stylesheet");
  put("notes.md", "# Notes");
  put("checks/toy_numbers.py", "print(262 % 8)");
  put("styleframes/sheet.png", "png");
  put("styleframes/c-resize/anim.js", "// not a beat: never scanned");
  put("beat-resize/renders/resize-16x9.mp4", "mp4");
  put("art/queue.png", "png");
  put("music/track.wav", "wav");
  const line = (files: string[], extra: object) => JSON.stringify({ files, ...extra });
  put(
    "manifest.jsonl",
    [
      line([join(lab, "art", "queue.png")], {
        backend: "comfy-cloud",
        prompt: "a queue",
        seed: 5,
        time: "2026-12-18T21:10:11",
      }),
      line([join(lab, "music", "track.wav")], {
        backend: "local edit (ffmpeg + numpy)",
        cost_usd: 0,
        time: "2026-12-18T23:15:00Z",
      }),
      "",
    ].join("\n"),
  );
  for (const id of ["b1-open", "b2-turn"]) {
    for (const root of ["index.html", "vertical.html", "square.html"]) {
      put(`beats/${id}/${root}`, "<html></html>");
    }
    put(`beats/${id}/renders/${id}-16x9.mp4`, "a render the import leaves behind");
  }
  // b1 has the lab's beat.json (its cues win over shot.json); b2, like the later beats, has none.
  // typeSum times each format, as the lab's b6 does.
  const cues = {
    card: 0.2,
    travel: [0.3, 0.5],
    typeSum: { "16x9": 0.3, "9x16": 0.4, "1x1": 0.4 },
    _film: 1,
    late: 1.5,
  };
  put("beats/b1-open/beat.json", { beat: "b1", cues });
  put("beats/b1-open/shot.json", { seed: 23, cues: {} });
  put("beats/b2-turn/shot.json", { seed: 23, cues: { coatIn: 0.5 } });
  put(SELECTOR.file, ANIM);
  put("beats/b1-open/audio/tick.wav", "wav");
  put("beats/b1-open/audio/pluck-6.wav", "wav");
  put("beats/b1-open/sfx.json", {
    events: [
      {
        t: 0.4,
        file: "beats/b1-open/audio/tick.wav",
        gain_db: -20,
        pan: 0,
        what: "tick",
        kind: "action",
      },
      { t: 0.5, synth: "knock", f0: 330, gain_db: -17, pan: 0.1, action: "hook retracts" },
      // At typeSum's 16:9 time, so it plays on that cue in each format.
      {
        t: 0.3,
        file: "beats/b1-open/audio/tick.wav",
        gain_db: -13,
        pan: -0.5,
        what: "the sum types",
      },
      {
        t: 0.6,
        src: "audio/pluck-6.wav",
        gain_db: -30,
        pan: 0,
        what: "score pluck",
        kind: "action",
      },
    ],
  });
  put("beats/b2-turn/sfx.json", {
    events: [
      {
        t: 0.55,
        sound: "projects/lab/sfx/slide.mp3",
        dur: 0.4,
        gain_db: -12,
        pan: -0.2,
        action: "coat handed over",
      },
    ],
  });
  mkdirSync(join(root, "projects", "lab", "sfx"), { recursive: true });
  writeFileSync(join(root, "projects", "lab", "sfx", "slide.mp3"), "mp3");
  return { root, lab };
}
