/**
 * Engine API v0 (S2) on the Unix socket: `GET /v0/info` and one `POST /v0/<route>` per request
 * type. Every body is parsed with the spec's schema at this boundary, before process or the
 * journal see it (T4 verify N4). A refusal answers with its `ApiError` body as is.
 */
import {
  AssembleRequest,
  AssetAddRequest,
  CheckRequest,
  ClipRequest,
  CuesBuildRequest,
  type CuesBuildResponse,
  type EngineInfo,
  FinishedRequest,
  GateDecideRequest,
  GateLinkRequest,
  type GateLinkResponse,
  GateOpenRequest,
  type GateOpenResponse,
  GateWaitRequest,
  type HostAnswer,
  HostEvent,
  HostListenRequest,
  type HostListenResponse,
  ImportRequest,
  type ImportResponse,
  JobCancelRequest,
  MakeWaitRequest,
  MixRequest,
  NewFilmRequest,
  type NewFilmResponse,
  NextRequest,
  type Note,
  NoteReadyRequest,
  PictureRequest,
  RenderRequest,
  type RoomFinished,
  SayRequest,
  StatusRequest,
  type StatusResponse,
  StepChangeRequest,
  StepShowRequest,
  StepWaitRequest,
  type StepWaitResponse,
  StepWhichRequest,
  type StepWhichResponse,
  StepYesRequest,
  SubmitRequest,
  type TeamAnswered,
  TeamAnswerRequest,
  type ToolSuggested,
  ToolSuggestRequest,
  ToolsRequest,
  VoiceJobRequest,
} from "@framevise/spec";
import { measureTakes } from "../film/read.ts";
import type { LocalVoiceOptions } from "../jobs/local-voice.ts";
import type { Journal } from "../journal/index.ts";
import { parseRecord, RefusalError } from "../process/index.ts";
import type { StepsFilm } from "../steps/film.ts";
import type { Finished } from "../steps/finished.ts";
import type { Host } from "../steps/host.ts";
import type { Making } from "../steps/making.ts";
import type { Suggests } from "../steps/suggest.ts";
import type { Letters, Team } from "../steps/team.ts";
import type { Who } from "../steps/who.ts";
import type { Tools } from "../tools/index.ts";
import { addToFilm, withAssetWarnings } from "./assets.ts";
import { createChecks } from "./checks.ts";
import { createMakers } from "./clip.ts";
import { buildCueFile } from "./cues.ts";
import type { Film, Films } from "./films.ts";
import { importFilm } from "./import.ts";
import { clearCueLeftovers } from "./make.ts";
import { newFilm } from "./new.ts";
import { readyNote } from "./notes.ts";
import { pageUrl } from "./page.ts";
import { refusalStatus } from "./status.ts";
import type { Handler } from "./transport/index.ts";
import type { Work } from "./work.ts";

export interface ApiOptions {
  info: EngineInfo;
  journal: Journal;
  films: Films;
  /**
   * The renders and videos, which go through the scheduler; without it there is no `render` and no
   * `assemble`, `mix` or `job` route.
   */
  work?: Work;
  /** How the local voice is run; the audio worker when absent. */
  voice?: LocalVoiceOptions | undefined;
  /** Counts the seconds of the whole film while it is made. */
  making?: Making | undefined;
  /** The engine home: a new or imported film joins its registry. */
  home: string;
  /** The gate page's origin (`http://127.0.0.1:<port>`) and session token. */
  page: { origin: string; token: string };
  log: (message: string) => void;
  /** What of the programs films need is here. Installing has no route on this API. */
  tools?: Tools;
  /** What the Director suggests of them. */
  suggests?: Suggests;
  /** Answers the hooks of a host; without it there is no `host` route. */
  host?: Host;
  /** Hands the user's notes to a Director whose host does not bring them. */
  team?: Team;
  /** Hears of the commands, which show that somebody works where no host tells it. */
  who?: Who;
  /** The files of a film that has its last yes. */
  finished?: Finished;
  /** New films go through the order before the six steps (`NewFilmOptions`). */
  earlierFilms?: boolean | undefined;
}

/** Routes of the Director alone: whoever runs one knows the last answer. */
const DIRECTORS = new Set([
  "next",
  "steps/show",
  "steps/yes",
  "steps/change",
  "steps/answer",
  "steps/suggest",
]);

/** What ends a `framevise wait` before the user's answer. */
const notesIn = ({ say, tool }: Letters, steps: StepsFilm): StepWaitResponse => {
  if (!tool) return { status: "notes", say };
  const again = steps.now().state === "waiting" ? `\n${STILL_WAITS}` : "";
  return { status: "notes", say: `${say}${again}`, tool };
};
const STILL_WAITS =
  "Run framevise wait in the background again: the step on show still waits for its yes.";

/** Told with a step at work, to a Director whose host brings no notes. */
const NOTES_BY_HAND =
  "The user can write to you in the app while you work. Here it does not come by itself: keep framevise wait --notes running in the background, and start it again each time it ends.";

export function createApi(options: ApiOptions): Handler {
  const { info, journal, films, work, voice, making, home, page, log, host, team, who } = options;
  const { earlierFilms, tools, suggests, finished } = options;
  const checks = createChecks();
  /** Where a gate is read: in the desktop app, and on the gate page. */
  const places = (gateId: string) => ({
    link: `framevise://gate/${gateId}`,
    url: pageUrl(page.origin, gateId, page.token),
  });
  /** The door of a new film; an earlier one has steps of its own names. */
  const stepsOf = (film: string) => {
    const { slug, steps } = films.byDir(film);
    if (steps) return steps;
    throw new RefusalError({
      error: "bad_request",
      message: `${slug} was begun with an earlier framevise and keeps its own steps: run framevise next`,
    });
  };
  /** The page's address holds the key that approves, so a new film's is never told. */
  const placesOf = (film: Film, gateId: string) => {
    const { link, url } = places(gateId);
    return film.steps ? { link } : { link, url };
  };
  /** `left` is aborted once the command that asks has ended without its answer. */
  const routes: Record<string, (body: unknown, left: AbortSignal) => unknown> = {
    next: async (body) => {
      const { film } = parseRecord(NextRequest, body, "request");
      const { slug, steps, process } = films.byDir(film);
      // What the team saved wrongly is told with the step.
      await steps?.table();
      if (!steps) return process.next();
      // So that it can name what is missing here before he promises it.
      await tools?.list();
      const now = steps.now();
      // A helper asks with its role; the Director has the answer from here on.
      if (body && !(body as { role?: string }).role) {
        steps.heard();
        steps.timeRead();
      }
      const alone =
        team && (now.state === "open" || now.state === "changes") && !team.brought(slug);
      return alone ? { ...now, lines: [...now.lines, NOTES_BY_HAND] } : now;
    },
    submit: (body) => {
      const { film, step, options } = parseRecord(SubmitRequest, body, "request");
      return films.byDir(film).process.submit(step, options);
    },
    "gate/open": (body): GateOpenResponse => {
      const { film, stage } = parseRecord(GateOpenRequest, body, "request");
      const { gate_id, status } = films.byDir(film).process.openGate(stage);
      return { gate_id, status, ...places(gate_id) };
    },
    "gate/link": (body): GateLinkResponse => {
      const request = parseRecord(GateLinkRequest, body, "request");
      if ("gate_id" in request) {
        const { gate_id } = request;
        const film = films.byGate(gate_id);
        const { slug } = film;
        if (!journal.gates(slug).some((g) => g.gate_id === gate_id)) {
          throw new RefusalError({ error: "not_found", message: `no gate ${gate_id} in ${slug}` });
        }
        return { gate_id, ...placesOf(film, gate_id) };
      }
      const film = films.byDir(request.film);
      const { slug } = film;
      const waiting = journal.gates(slug).find((g) => g.status === "pending");
      if (!waiting) {
        throw new RefusalError({
          error: "out_of_order",
          message: `nothing of ${slug} waits on the owner: no gate is open`,
        });
      }
      return { gate_id: waiting.gate_id, ...placesOf(film, waiting.gate_id) };
    },
    "note/ready": (body): Note => {
      const request = parseRecord(NoteReadyRequest, body, "request");
      return readyNote(journal, films.byDir(request.film), request);
    },
    "gate/wait": (body) => {
      const { gate_id, maxMs } = parseRecord(GateWaitRequest, body, "request");
      return films.byGate(gate_id).process.wait(gate_id, maxMs);
    },
    "gate/decide": (body) => {
      const { gate_id, verdict, note, pick } = parseRecord(GateDecideRequest, body, "request");
      return films.byGate(gate_id).process.decide(gate_id, verdict, note, pick);
    },
    import: (body): Promise<ImportResponse> =>
      importFilm(parseRecord(ImportRequest, body, "request"), { journal, home, log }),
    "films/new": (body): NewFilmResponse =>
      newFilm(parseRecord(NewFilmRequest, body, "request"), {
        journal,
        films,
        home,
        log,
        earlier: earlierFilms,
      }),
    "steps/show": (body) => {
      const { film, step } = parseRecord(StepShowRequest, body, "request");
      const steps = stepsOf(film);
      // Read first, so that what is shown can answer it.
      const say = team?.tell({ slug: films.byDir(film).slug, steps });
      if (say !== undefined) {
        throw new RefusalError({
          error: "out_of_order",
          message: `Nothing was shown yet, because a note came before it.\n${say}\nThen run framevise show again.`,
        });
      }
      return steps.show(step);
    },
    "steps/yes": (body) => {
      const { film, ...request } = parseRecord(StepYesRequest, body, "request");
      return stepsOf(film).yes(request);
    },
    "steps/change": (body) => {
      const { film, step, words } = parseRecord(StepChangeRequest, body, "request");
      return stepsOf(film).change(step, words);
    },
    "steps/answer": async (body): Promise<TeamAnswered> => {
      const { film, ...request } = parseRecord(TeamAnswerRequest, body, "request");
      return { film: films.byDir(film).slug, ...(await stepsOf(film).answer(request)) };
    },
    "steps/wait": async (body, left) => {
      const { film, maxMs, notes } = parseRecord(StepWaitRequest, body, "request");
      const steps = stepsOf(film);
      const { slug } = films.byDir(film);
      if (!notes) {
        const ends = who?.waits(slug) ?? (() => {});
        left.addEventListener("abort", ends);
        let brought: Letters | undefined;
        let stop = () => {};
        try {
          const answer = await new Promise<StepWaitResponse>((resolve, reject) => {
            steps.wait(maxMs).then(resolve, reject);
            if (!team || left.aborted) return;
            stop = team.awaits({ slug, steps }, (letters) => {
              brought = letters;
              resolve(notesIn(letters, steps));
            });
            left.addEventListener("abort", stop);
          });
          // Read by now, so they are told even where he answered in the same moment.
          if (brought) return notesIn(brought, steps);
          if (answer.status === "answered" && !left.aborted) {
            steps.heard();
            who?.heard(slug);
            who?.came(slug);
          }
          return answer;
        } finally {
          stop();
          left.removeEventListener("abort", stop);
          left.removeEventListener("abort", ends);
          ends();
        }
      }
      if (!team || team.brought(slug)) {
        throw new RefusalError({
          error: "bad_request",
          message: "The user's notes come to you by themselves here: there is nothing to wait for.",
        });
      }
      const say = steps.wrongDraft() ?? (await team.tellNext({ slug, steps }, maxMs));
      return say === undefined ? { status: "pending" } : { status: "notes", say };
    },
    "asset/add": (body) => {
      const request = parseRecord(AssetAddRequest, body, "request");
      return addToFilm(films.byDir(request.film), request, home);
    },
    check: async (body) => {
      const request = parseRecord(CheckRequest, body, "request");
      const film = films.byDir(request.film);
      const { dir, slug, process } = film;
      const answer = await checks.check(dir, request, {
        journal,
        slug,
        lab: process.mode === "lab",
      });
      return withAssetWarnings(answer, film, home);
    },
    "cues/build": async (body): Promise<CuesBuildResponse> => {
      const { film } = parseRecord(CuesBuildRequest, body, "request");
      const { dir } = films.byDir(film);
      clearCueLeftovers(dir);
      await measureTakes(dir);
      return buildCueFile(dir);
    },
    status: (body): StatusResponse => {
      const { film } = parseRecord(StatusRequest, body, "request");
      const f = films.byDir(film);
      // The gate says only `pending`: a step asked again is told as a note of the engine's own.
      const asked = f.process.askedAgain();
      const own: Note[] = asked
        ? [{ id: "asked-again", kind: "text", where: {}, text: asked, state: "open" }]
        : [];
      return {
        film: f.slug,
        mode: f.process.mode,
        stage: currentStage(f),
        gates: journal.gates(f.slug),
        jobs: journal.jobs(f.slug),
        notes: [...journal.notes(f.slug), ...own],
      };
    },
  };

  if (tools) {
    routes.tools = (body) => tools.list(parseRecord(ToolsRequest, body, "request").again);
  }

  if (tools && suggests) {
    routes["steps/suggest"] = async (body): Promise<ToolSuggested> => {
      const { film, tool, why } = parseRecord(ToolSuggestRequest, body, "request");
      const steps = stepsOf(film);
      const { slug } = films.byDir(film);
      const now = steps.now();
      if (!now.step)
        throw new RefusalError({ error: "out_of_order", message: now.lines.join("\n") });
      const { tools: found } = await tools.list(true);
      const made = suggests.suggest(slug, found, tool, why);
      return {
        ...{ film: slug, suggests: made },
        lines: [
          "The user sees it in the app, with a button to install it. Do not ask for it in the chat too.",
          "Go on with what does not need it. framevise wait, in the background, ends when it is ready, when it failed or when the user says no.",
        ],
      };
    };
  }

  if (host) {
    routes.host = (body): HostAnswer => host.answer(parseRecord(HostEvent, body, "request"));
    routes["host/listen"] = (body): Promise<HostListenResponse> =>
      host.listen(parseRecord(HostListenRequest, body, "request"));
    routes["steps/which"] = (body): StepWhichResponse => {
      const { folder } = parseRecord(StepWhichRequest, body, "request");
      const film = host.which(folder);
      if (film) return { film: film.dir };
      throw new RefusalError({
        error: "not_found",
        message: `there is no film in ${folder}. Start one: framevise new <name>`,
      });
    };
  }

  if (finished) {
    routes.finished = (body): RoomFinished => {
      const { film: dir, ...asked } = parseRecord(FinishedRequest, body, "request");
      const film = films.byDir(dir);
      if (stepsOf(dir).now().state !== "done") {
        throw new RefusalError({
          error: "out_of_order",
          message: `${film.slug} is not done yet: it is exported once its last step has the user's yes.`,
        });
      }
      finished.make(film);
      const files = finished.asked(film, asked);
      if (files) return files;
      throw new RefusalError({
        error: "not_found",
        message: `The video of ${film.slug} that got the yes is not in its folder any more. Render it again and show it.`,
      });
    };
  }

  if (work) {
    const makers = createMakers({ journal, scheduler: work.scheduler, voice, making });
    routes["make/picture"] = (body) => {
      const request = parseRecord(PictureRequest, body, "request");
      return makers.picture(films.byDir(request.film), request);
    };
    routes["make/clip"] = (body) => {
      const request = parseRecord(ClipRequest, body, "request");
      return makers.clip(films.byDir(request.film), request);
    };
    routes["make/say"] = (body) => {
      const request = parseRecord(SayRequest, body, "request");
      return makers.say(films.byDir(request.film), request);
    };
    routes["make/wait"] = (body) => {
      const request = parseRecord(MakeWaitRequest, body, "request");
      return makers.wait(films.byDir(request.film), request);
    };
    routes.render = (body) => {
      const request = parseRecord(RenderRequest, body, "request");
      return work.render(films.byDir(request.film), request);
    };
    routes.assemble = (body) => {
      const request = parseRecord(AssembleRequest, body, "request");
      return work.assemble(films.byDir(request.film), request);
    };
    routes.mix = (body) => {
      const request = parseRecord(MixRequest, body, "request");
      return work.mix(films.byDir(request.film), request);
    };
    routes["job/voice"] = (body) => {
      const request = parseRecord(VoiceJobRequest, body, "request");
      return work.voice(films.byDir(request.film), request);
    };
    routes["job/cancel"] = (body) => {
      const { film, id } = parseRecord(JobCancelRequest, body, "request");
      return work.cancelJob(films.byDir(film), id);
    };
  }

  /**
   * A command for a new film is a sign of its team, and those of the Director tell or follow the
   * answer. A wait only listens, and asks again by itself.
   */
  const seen = (name: string, body: unknown) => {
    const { film } = (body ?? {}) as { film?: unknown };
    if (!who || name === "steps/wait" || typeof film !== "string") return;
    try {
      const { slug, steps } = films.byDir(film);
      if (!steps) return;
      if (DIRECTORS.has(name)) who.heard(slug);
      who.came(slug);
    } catch {
      // The route says what is wrong with the film.
    }
  };

  return async (request) => {
    const path = new URL(request.url).pathname;
    try {
      if (request.method === "GET" && path === "/v0/info") return json(200, info);
      const name = path.replace(/^\/v0\//, "");
      const route =
        request.method === "POST" && Object.hasOwn(routes, name) ? routes[name] : undefined;
      if (!path.startsWith("/v0/") || !route) {
        return json(404, { error: "not_found", message: `no route ${request.method} ${path}` });
      }
      let body: unknown;
      try {
        body = JSON.parse(await request.text());
      } catch {
        return json(400, { error: "bad_request", message: "the body is not JSON" });
      }
      seen(name, body);
      return json(200, (await route(body, request.signal)) ?? null);
    } catch (e) {
      if (e instanceof RefusalError) return json(refusalStatus(e.body), e.body);
      log(`${request.method} ${path} failed: ${e instanceof Error ? (e.stack ?? e.message) : e}`);
      return json(500, { error: "internal", message: e instanceof Error ? e.message : String(e) });
    }
  };
}

/**
 * The stage the film is on, or null once every stage is done. `next` answers it, or refuses
 * naming what the current stage waits on: its gate slug, or its id when it has no gate.
 */
function currentStage(film: Film): string | null {
  try {
    return film.process.next()?.stage ?? null;
  } catch (e) {
    const held = e instanceof RefusalError ? e.body.expected?.gate : undefined;
    if (held === undefined) throw e;
    return film.definition.stages.find((s) => (s.gate ?? s.id) === held)?.id ?? null;
  }
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}
