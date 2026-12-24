/**
 * `framevise job`: a film's spoken take (`job run voice`) and the cancelling of a job. A take is a
 * folder `voice/<id>/` that is never written over, and one manifest row, audio first. The row is
 * written only for a take whose job the journal holds as done, with the hashes of what is there,
 * so a take an engine finished and did not record is adopted at the next ask, and nothing is made
 * twice. The same lines and settings again answer with the take they have.
 */
import { createHash } from "node:crypto";
import { existsSync, lstatSync, readdirSync, rmSync } from "node:fs";
import {
  Asset,
  Driver,
  FilmCapabilities,
  FilmSource,
  filmSources,
  type Job,
  type JobCancelResponse,
  RENDER_WAIT_MS,
  SaidLine,
  VOICE_LINES_FILE,
  VOICE_LINES_MAX_BYTES,
  type VoiceJobRequest,
  type VoiceJobResponse,
  VoiceLines,
  type VoiceProvider,
  VoiceTake,
} from "@framevise/spec";
import { filmPath } from "../film/confine.ts";
import { readFilmFile, readFilmJson } from "../film/read.ts";
import {
  ALIGNER_STEP_MS,
  cannotSpeak,
  heardLines,
  type LocalVoiceInput,
  type LocalVoiceOptions,
  PENDING_ROWS,
  type PendingRow,
  pendingRow,
  takeFolder,
  VOICE_KIND,
} from "../jobs/local-voice.ts";
import type { JobHandle, Scheduler } from "../jobs/scheduler.ts";
import type { Journal } from "../journal/index.ts";
import { appendAssets, MANIFEST, readManifest } from "../manifest/write.ts";
import { parseRecord, RefusalError } from "../process/index.ts";
import type { Film } from "./films.ts";

export interface Voice {
  voice(film: Film, request: VoiceJobRequest): Promise<VoiceJobResponse>;
}

const DEFAULT_VOICE = "af_heart";

/** What an ask says: its lines and forms, and the hash of them and the settings. */
type Asked = Pick<LocalVoiceInput, "lines" | "spoken" | "settings">;

const refuse = (message: string) => new RefusalError({ error: "validation", message });

/** The scheduler, keeping the handle of each job under way, which `job cancel` stops. */
export function cancellable(made: Scheduler, journal: Journal) {
  const live = new Map<string, { film: string; handle: JobHandle }>();
  const scheduler: Scheduler = {
    close: () => made.close(),
    submit: (request, options) => {
      const handle = made.submit(request, options);
      live.set(handle.id, { film: request.film, handle });
      void handle.done.then(() => live.delete(handle.id));
      return handle;
    },
  };
  const cancel = async (film: Film, id: string): Promise<JobCancelResponse> => {
    const running = live.get(id);
    if (running?.film === film.slug) {
      running.handle.cancel();
      const { job } = await running.handle.done;
      return { job };
    }
    const job: Job | undefined = journal.jobs(film.slug).find((j) => j.id === id);
    if (!job) {
      const message = `${film.slug} has no job ${id}: framevise job list names them`;
      throw new RefusalError({ error: "not_found", message });
    }
    return { job, note: "this job had already ended" };
  };
  return { scheduler, cancel };
}

export function createVoice({
  journal,
  scheduler,
  log,
  options = {},
}: {
  journal: Journal;
  scheduler: Scheduler;
  log: (message: string) => void;
  options?: LocalVoiceOptions;
}): Voice {
  /** Takes being made or not yet answered, by film, settings and the name asked for. */
  const runs = new Map<string, Run>();

  /** Writes the row of every take whose job is done and whose row an engine did not write. */
  const adopt = (film: Film) => {
    let names: string[];
    try {
      names = readdirSync(filmPath(film.dir, PENDING_ROWS));
    } catch (e) {
      const { code } = e as NodeJS.ErrnoException;
      if (code === "ENOENT") return;
      if (code !== "ENOTDIR") throw e;
      throw refuse(
        `a file stands where framevise keeps a folder, at .fv or ${PENDING_ROWS}: remove it and run again`,
      );
    }
    // `._` files are what a Mac leaves on a drive that keeps no attributes of its own.
    for (const name of names.filter((n) => n.endsWith(".json") && !n.startsWith("."))) {
      const path = `${PENDING_ROWS}/${name}`;
      let pending: PendingRow;
      let row: Asset;
      try {
        pending = readFilmJson(film.dir, path, VOICE_LINES_MAX_BYTES * 4) as PendingRow;
        row = Asset.parse(pending.row);
      } catch (e) {
        log(`${film.slug}: ${path} cannot be read (${e instanceof Error ? e.message : e})`);
        continue;
      }
      const job = journal.jobs(film.slug).find((j) => j.id === pending.job);
      // Under way, or not this engine's to judge.
      if (!job || job.status === "queued" || job.status === "running") continue;
      const recorded = row.files.every((f) =>
        job.made?.some((m) => m.path === f.path && m.sha256 === f.sha256),
      );
      const listed = readManifest(film.dir).some((r) => r.id === row.id);
      if (job.status === "done" && recorded && !listed && intact(film.dir, row)) {
        // `appendAssets` follows a link, and a film may bring one.
        filmPath(film.dir, MANIFEST);
        appendAssets(film.dir, [row]);
      }
      rmSync(filmPath(film.dir, path), { force: true });
    }
  };

  /** The take these settings already have, its files as their row says. */
  const takeOf = (film: Film, asked: Asked, id: string | undefined) => {
    for (const row of readManifest(film.dir)) {
      const params = (row.params ?? {}) as { settings?: unknown };
      if (params.settings !== asked.settings || (id !== undefined && row.id !== id)) continue;
      const take = described(row, asked);
      if (take && intact(film.dir, row)) return { take, row };
    }
    return undefined;
  };

  const taken = (film: Film, name: string) =>
    lstatSync(filmPath(film.dir, takeFolder(name), { linkItself: true }), {
      throwIfNoEntry: false,
    }) !== undefined ||
    existsSync(filmPath(film.dir, pendingRow(name))) ||
    readManifest(film.dir).some((r) => r.id === name) ||
    [...runs.values()].some((r) => r.film === film.slug && !r.settled && r.take === name);

  const nextName = (film: Film) => {
    let n = 1;
    while (taken(film, `kokoro-${n}`)) n++;
    return `kokoro-${n}`;
  };

  const start = (film: Film, input: LocalVoiceInput): Run => {
    const handle = scheduler.submit({ film: film.slug, kind: VOICE_KIND, input });
    const run: Run = {
      film: film.slug,
      take: input.take,
      job: handle.id,
      settled: false,
      finished: Promise.resolve(),
    };
    run.finished = handle.done.then(({ job }) => {
      try {
        if (job.status === "cancelled") {
          throw new Error("the voice job was cancelled: run it again to start");
        }
        if (job.status !== "done") {
          throw new Error(`the voice job ${job.status}: ${job.reason ?? "no reason"}`);
        }
        adopt(film);
        if (!takeOf(film, input, input.take)) {
          throw new Error(
            `${takeFolder(input.take)} was made and not recorded: manifest.jsonl has another asset "${input.take}", or a file changed; ask again with another --id`,
          );
        }
      } catch (e) {
        run.failed = e instanceof Error ? e.message : String(e);
      }
      run.settled = true;
    });
    return run;
  };

  const answer = (film: Film, asked: Asked, id: string | undefined): VoiceJobResponse => {
    const found = takeOf(film, asked, id);
    if (!found) throw refuse("the take is not there: run framevise job run voice again");
    return { status: "done", ...done(film, found.take, found.row) };
  };

  return {
    async voice(film, request) {
      film.process.checkJob(VOICE_KIND);
      // Before anything is spoken: the row is appended there, and the list is printed from there.
      filmPath(film.dir, MANIFEST);
      listedSources(film.dir);
      providerFor(request.with ?? voiceOf(film.dir) ?? "kokoro");
      const { lines, spoken } = readLines(film.dir);
      const voice = request.voice ?? DEFAULT_VOICE;
      const speed = request.speed ?? 1;
      const forms = Object.entries(spoken ?? {}).sort(([a], [b]) => (a < b ? -1 : 1));
      const settings = createHash("sha256")
        .update(JSON.stringify(["kokoro", voice, speed, lines, forms]))
        .digest("hex");
      const asked: Asked = { lines, ...(spoken ? { spoken } : {}), settings };
      const key = JSON.stringify([film.dir, settings, request.id ?? null]);
      let run = runs.get(key);
      // One that made its take and was not asked again: the take is looked for like any other. A
      // failure or a cancel nobody was told is told once, so that asking on undoes no cancel.
      if (run?.settled && run.failed === undefined) run = undefined;
      if (!run) {
        adopt(film);
        if (takeOf(film, asked, request.id)) return answer(film, asked, request.id);
        if (request.id !== undefined && taken(film, request.id)) {
          throw refuse(
            `there is a take or an asset "${request.id}" already, and it is never written over: give another --id`,
          );
        }
        const why = cannotSpeak(options);
        if (why !== undefined) throw refuse(why);
        const take = request.id ?? nextName(film);
        const input: LocalVoiceInput = {
          dir: film.dir,
          take,
          ...asked,
          voice,
          speed,
        };
        run = start(film, input);
        runs.set(key, run);
      }
      let timer: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([
        run.finished,
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, Math.min(request.maxMs ?? RENDER_WAIT_MS, RENDER_WAIT_MS));
        }),
      ]);
      clearTimeout(timer);
      if (!run.settled) {
        const reason = journal.jobs(film.slug).find((j) => j.id === run.job)?.reason;
        return { status: "pending", job: run.job, ...(reason ? { reason } : {}) };
      }
      runs.delete(key);
      if (run.failed !== undefined) {
        return { status: "failed", misses: [{ message: run.failed }] };
      }
      return answer(film, asked, run.take);
    },
  };
}

interface Run {
  film: string;
  take: string;
  job: string;
  settled: boolean;
  failed?: string;
  finished: Promise<void>;
}

/**
 * The one place a provider is chosen: each one that can make a take has its case here, with what
 * it needs to run.
 */
function providerFor(name: VoiceProvider): "kokoro" {
  switch (name) {
    case "kokoro":
      return name;
    case "none":
      throw refuse(
        'film.json says capabilities.voice is "none", so this film has no voice: change it, or ask with --with kokoro',
      );
    case "elevenlabs":
      throw refuse(
        "the ElevenLabs voice is not connected to this command yet, and nothing was sent: ask with --with kokoro",
      );
  }
}

/** The film's own choice of voice. */
function voiceOf(dir: string): VoiceProvider | undefined {
  const film = readFilmJson(dir, "film.json") as { capabilities?: unknown } | null;
  return parseRecord(FilmCapabilities.optional(), film?.capabilities, "film.json capabilities")
    ?.voice;
}

/** What `voice/lines.json` says: a stranger's text, held to the spec's limits. */
function readLines(dir: string): VoiceLines {
  let raw: unknown;
  try {
    raw = readFilmJson(dir, VOICE_LINES_FILE, VOICE_LINES_MAX_BYTES);
  } catch (e) {
    if (!(e instanceof RefusalError) || e.body.error !== "not_found") throw e;
    throw refuse(
      `there is no ${VOICE_LINES_FILE}: write what the voice says there, as {"lines": ["A cache is a bet."], "spoken": {}}, each line word for word as script.md has it`,
    );
  }
  return parseRecord(VoiceLines, raw, VOICE_LINES_FILE);
}

/**
 * The film's sources, from the two keys that list them, so a film unfinished elsewhere keeps its
 * own. One that cannot be read is refused by name: a list printed without it would drop it.
 */
function listedSources(dir: string) {
  const film = readFilmJson(dir, "film.json") as { sources?: unknown; timeline?: unknown } | null;
  const broken = (at: string, why: string | undefined) =>
    refuse(
      `film.json ${at} cannot be read (${why}), and the list of sources would be printed without it: mend it or take it out, then run again`,
    );
  const given = film?.sources ?? [];
  if (!Array.isArray(given)) throw broken("sources", "it is not a list");
  const sources = given.map((entry, i) => {
    const source = FilmSource.safeParse(entry);
    if (source.success) return source.data;
    const { id } = (entry ?? {}) as { id?: unknown };
    const name = typeof id === "string" ? ` (${JSON.stringify(id.slice(0, 80))})` : "";
    const [issue] = source.error.issues;
    throw broken(`sources/${i}${name}`, `${issue?.path.join("/")}: ${issue?.message}`);
  });
  const timeline = film?.timeline as { driver?: unknown } | undefined;
  const driver = Driver.optional().safeParse(timeline?.driver);
  if (!driver.success) throw broken("timeline/driver", driver.error.issues[0]?.message);
  return {
    timeline: timeline !== undefined,
    listed: filmSources({
      ...(film?.sources === undefined ? {} : { sources }),
      timeline: driver.data && { driver: driver.data },
    }),
  };
}

/** Whether every file of the row is there with the bytes it records. */
function intact(dir: string, row: Asset): boolean {
  try {
    return row.files.every(
      (f) => createHash("sha256").update(readFilmFile(dir, f.path)).digest("hex") === f.sha256,
    );
  } catch (e) {
    if (e instanceof RefusalError) return false;
    throw e;
  }
}

/** A take as its row tells it; undefined for a row this command did not write. */
function described(row: Asset, asked: Asked): VoiceTake | undefined {
  const params = (row.params ?? {}) as Record<string, unknown>;
  const [audio, words] = row.files;
  const read = SaidLine.array().safeParse([params.amounts, params.numbers].flat()).data;
  return VoiceTake.safeParse({
    id: row.id,
    audio: audio?.path,
    words: words?.path,
    seconds: params.seconds,
    voice: params.voice,
    speed: params.speed,
    credits: row.cost.credits,
    amounts: params.amounts,
    numbers: params.numbers,
    // From the ask's own words, whose hash the row holds: a film may bring a row that says others.
    heard: heardLines(asked.lines, asked.spoken, read),
  }).data;
}

/** The answer for a take that is there: what to paste, and what to do next. */
function done({ dir }: Film, take: VoiceTake, row: Asset) {
  const aligner = (row.params as { aligner?: { model?: string; stepMs?: number } }).aligner;
  const { listed, timeline } = listedSources(dir);
  const own = listed.find((s) => s.kind === "voice");
  const entry: FilmSource = {
    id: own?.id ?? "voice",
    kind: "voice",
    take: take.id,
    words: take.words,
    aligner: {
      model: aligner?.model ?? "unknown",
      stepMs: aligner?.stepMs ?? ALIGNER_STEP_MS,
    },
  };
  const sources = own ? listed.map((s) => (s === own ? entry : s)) : [...listed, entry];
  const marked = take.heard.some((line) => line.note);
  const note = [
    "show the user every line of heard beside script.md: it is what the voice says, in order",
    marked ? "where a line says to listen, its words cannot be read, so listen to it" : undefined,
    "where one is wrong, mend voice/lines.json and run again",
    `listen to ${take.audio}`,
    'make "sources" in film.json the list given here',
    ...(timeline ? ['and take out "timeline"'] : []),
    "set each beat's voice slice and length from the words, then run framevise cues build",
  ];
  return { take, sources, note: note.filter(Boolean).join("; ") };
}
