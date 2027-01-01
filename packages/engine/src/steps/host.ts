/**
 * What a host's hook or plugin asks: may this tool run, and what did the user write. The engine
 * decides alone, and says nothing in a conversation that has no part in a new film. This stops
 * haste, not malice: a helper has a free shell.
 */
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import {
  FOUND_MAX,
  type HostAnswer,
  type HostEvent,
  type HostListenRequest,
  type HostListenResponse,
  type RoomWork,
  Slug,
  STEP_NAMES,
  type StepId,
  WORK_TEXT_MAX,
} from "@framevise/spec";
import type { Film, Films } from "../api/films.ts";
import { registeredDirs } from "../client/registry.ts";
import { inside, realTarget } from "../film/confine.ts";
import type { Journal } from "../journal/index.ts";
import { RefusalError } from "../process/refusal.ts";
import type { Said, StepsFilm } from "./film.ts";
import { broughtBy, EXAMPLE, readFind } from "./finds.ts";
import { scenesIn } from "./growing.ts";
import { SERIES, STEPS } from "./order.ts";
import { foundIn, handedIn, type Use, useOf } from "./pictures.ts";
import {
  DIRECTOR,
  NOT_A_HELPERS,
  orderIn,
  ordersWithin,
  readsBackground,
  toolsIn,
} from "./shell.ts";
import { openTeam, type Team } from "./team.ts";
import { fromTheUser, ideaIn, withoutMarks } from "./words.ts";
import { helpersIn, workOf } from "./work.ts";

/** A film that goes through the six steps. */
export type NewFilm = Film & { steps: StepsFilm };

/** What is kept, in memory alone, of a conversation that leads no film. */
const KEPT_WORDS = 20;
const KEPT_CONVERSATIONS = 50;
/** The most calls of tools kept of one helper. */
const KEPT_USES = 60;

interface Unled {
  said: Said[];
  opened: Set<string>;
  /** The film it is about to make: the call is seen before the film is there. */
  makes?: string;
}

export interface Host {
  answer(event: HostEvent): HostAnswer;
  /** Holds until there is a note for a conversation at rest. */
  listen(request: HostListenRequest): Promise<HostListenResponse>;
  /** The new film meant in `folder` when none is named: the one worked on last. */
  which(folder: string): NewFilm | undefined;
}

export interface HostOptions {
  journal: Journal;
  films: Films;
  home: string;
  memory: HostMemory;
  /** The Director's turn on a film goes on or is over. */
  changed?: (film: string) => void;
}

/** The words of conversations before they lead a film, read by the films (`heard`). */
export interface HostMemory {
  unled: Map<string, Unled>;
  /** The film each conversation leads, as the journal has it: a hook asks for it at every call. */
  led: Map<string, string | undefined>;
  /** When each helper last did something that the host asks about. */
  seen: Map<string, number>;
  /** What was written last to a helper that goes on, by its id or name. */
  sent: Map<string, string>;
  /** What each helper's last calls of a tool say of the pictures it makes. */
  uses: Map<string, Use[]>;
  team: Team;
}

export const openMemory = (): HostMemory => ({
  unled: new Map(),
  led: new Map(),
  seen: new Map(),
  sent: new Map(),
  uses: new Map(),
  team: openTeam(),
});

/** The work at hand in `film`; none when it is finished, or goes the earlier steps. */
export function workIn(
  journal: Journal,
  memory: HostMemory,
  film: Film,
  making: RoomWork["making"],
  pictures: Pick<RoomWork, "pictures" | "found" | "growing">,
  away: boolean,
): RoomWork | undefined {
  const step = film.steps?.now().step;
  if (!step) return undefined;
  const director = memory.team.director(film.slug);
  const rows = journal.host(film.slug);
  const idea = rows.find(({ row }) => row.what === "idea")?.row;
  return {
    director,
    ...(away ? { away: true } : {}),
    ...(idea?.what === "idea" ? { idea: withoutMarks(idea.text) } : {}),
    ...workOf(rows, step, film.dir, memory.seen),
    ...pictures,
    ...(making ? { making } : {}),
  };
}

/** All the user wrote in the conversations that lead `film`, oldest first. */
export function heardIn(journal: Journal, memory: HostMemory, film: string): Said[] {
  const leaders = new Set(
    journal.host(film).flatMap(({ row }) => (row.what === "leads" ? [row.session] : [])),
  );
  // The conversation that made the film, before any later call of its own.
  for (const [session, { makes }] of memory.unled) if (makes === film) leaders.add(session);
  const said = [...leaders].flatMap((session) => [
    ...journal.toldBy(session).flatMap(({ seq, row }) => {
      // Asked again: an earlier framevise wrote down the reports of helpers too.
      const text = row.what === "said" ? fromTheUser(row.text) : undefined;
      return text === undefined ? [] : [{ seq, text }];
    }),
    ...(memory.unled.get(session)?.said ?? []),
  ]);
  return said.sort((a, b) => a.seq - b.seq);
}

const SHELLS = new Set(["bash", "shell", "monitor"]);
const HELPERS = new Set(["agent", "task", "sendmessage", "subagent"]);
/** Who draws and moves things: their craft has pages that the Director has to name. */
const DRAWS = new Set(["fv-art-director", "fv-animator"]);
const WRITERS = new Set(["write", "edit", "multiedit", "notebookedit", "patch", "apply_patch"]);

/** What a host lets an agent send itself later: it comes as a message of the user, with no mark. */
const LATER = new Set([
  ...["croncreate", "schedulewakeup"],
  ...["automation_create", "automation_update", "opencode_session_prompt"],
]);

const COMMANDS = [...DIRECTOR, "tools"].map((name) => `framevise ${name}`).join(", ");

export function openHost({ journal, films, home, memory, changed }: HostOptions): Host {
  const { unled } = memory;

  const found = (find: () => Film): Film | undefined => {
    try {
      return find();
    } catch (e) {
      if (e instanceof RefusalError) return undefined;
      throw e;
    }
  };
  const stepsFilm = (find: () => Film): NewFilm | undefined => {
    const film = found(find);
    return film?.steps ? (film as NewFilm) : undefined;
  };
  const called = (slug: string) =>
    Slug.safeParse(slug).success ? found(() => films.byGate(`${slug}.intent`)) : undefined;
  const named = (slug: string) => stepsFilm(() => films.byGate(`${slug}.intent`));

  /** The conversation's memory, the oldest conversation forgotten where there are too many. */
  const remembered = (session: string): Unled => {
    const kept = unled.get(session) ?? { said: [], opened: new Set<string>() };
    unled.delete(session);
    unled.set(session, kept);
    const [oldest] = unled.keys();
    if (unled.size > KEPT_CONVERSATIONS && oldest !== undefined) unled.delete(oldest);
    return kept;
  };

  /** The film the conversation leads. */
  const ledBy = (session: string): NewFilm | undefined => {
    const makes = unled.get(session)?.makes;
    const made = makes === undefined ? undefined : named(makes);
    if (made) lead(session, made);
    if (!memory.led.has(session)) memory.led.set(session, journal.ledBy(session));
    const slug = memory.led.get(session);
    return slug === undefined ? undefined : named(slug);
  };

  const lead = (session: string, film: NewFilm) => {
    const kept = unled.get(session);
    if (kept) delete kept.makes;
    if (memory.led.get(session) === film.slug) return;
    journal.appendHost(film.slug, { session, what: "leads" });
    const idea = ideaIn(kept?.said.map(({ text }) => text) ?? []);
    if (idea && !journal.host(film.slug).some(({ row }) => row.what === "idea")) {
      const text = idea.slice(0, WORK_TEXT_MAX);
      journal.appendHost(film.slug, { session, what: "idea", text });
    }
    memory.led.set(session, film.slug);
  };

  /** Every film `folder` lies in or holds, the earlier ones too. */
  const near = (folder: string): Film[] => {
    const at = real(folder);
    return registeredDirs(home).flatMap((stored) => {
      const dir = real(stored);
      if (dir !== at && !inside(dir, at) && dirname(dir) !== at) return [];
      const film = found(() => films.byDir(stored));
      return film ? [film] : [];
    });
  };

  const which: Host["which"] = (folder) => {
    const at = real(folder);
    const found = near(folder).flatMap((film) => (film.steps ? [film as NewFilm] : []));
    // The folder it is called in, or one above, is a film's own.
    const own = found.find((f) => f.dir === at || inside(f.dir, at));
    if (own) return own;
    return found.toSorted((a, b) => journal.lastSeq(b.slug) - journal.lastSeq(a.slug))[0];
  };

  /** The new film whose folder holds `path`. */
  const holding = (path: string): NewFilm | undefined => {
    for (let dir = dirname(path); ; dir = dirname(dir)) {
      if (existsSync(join(dir, "film.json"))) return stepsFilm(() => films.byDir(dir));
      if (dirname(dir) === dir) return undefined;
    }
  };

  /** Why a maker of pictures may not start on `text`: it names no page that says how it is done. */
  const unnamed = (text: string, maker: string | undefined): string | undefined =>
    !DRAWS.has(maker ?? "") || /^[ \t]*Open:[ \t]*\S/im.test(text)
      ? undefined
      : "The message does not say which skills this job needs. Add a line, for example: " +
        "Open: fv-svg and its page on letters. Which skill is for what stands in fv-directing, " +
        "references/team.md. When it needs nothing new: Open: nothing new";

  /** Why the user could not read what the viewer found, as `text` says it. */
  const tooLong = (text: string): string | undefined => {
    const { length } = foundIn(text) ?? "";
    return length <= FOUND_MAX
      ? undefined
      : `The line Found: has ${length} letters, and the user reads at most ${FOUND_MAX} in the app. ` +
          "Say the one thing the viewer did not get, in one sentence of theirs.";
  };

  /** Why a helper may not work on what `text` asks, or undefined. `led`: the caller's own film. */
  const brief = (
    text: string,
    agent: string | undefined,
    led: NewFilm | undefined,
    session: string,
    cwd: string,
  ): string | undefined => {
    const name = /^\s*Video:\s*(?:\S*\/)?([\w-]+)/.exec(text)?.[1];
    if (name === undefined && !led) {
      // The helpers of a film with the earlier steps have the same names and no such line.
      const films = near(cwd);
      const earlier = films.filter((film) => !film.steps);
      const only = earlier.length === films.length;
      if (earlier.some((film) => only || text.includes(film.slug))) return undefined;
    }
    if (name === undefined) {
      return led
        ? `Every message to a helper begins with the line: Video: ${led.slug}`
        : "No film is open for this helper. Start one with framevise new <name>; every message to a helper then begins with the line: Video: <name>";
    }
    const any = called(name);
    if (!any) return `There is no video ${name}. Start it: framevise new ${name}`;
    if (!any.steps) return undefined;
    const film = any as NewFilm;
    if (led && film.slug !== led.slug) {
      return `This conversation leads ${led.slug}. To work on ${name}, run framevise next --film ${name} first.`;
    }
    const { step, state, who, closed, lines } = film.steps.now();
    if (!step) return lines.join("\n");
    const step_ = STEP_NAMES[step];
    // A message of the user about it opens the work on it again.
    const shut = state === "waiting" && film.steps.asked() === undefined;
    const late = shut ? film.steps.toMake() : [];
    if (shut && !late.some((file) => text.includes(basename(file)))) {
      return late.length === 0
        ? `${step_} was shown and waits for the user's answer. Nobody works until then.`
        : `${step_} was shown and waits for the user's answer. Until then only these files of it are made: ` +
            `${late.join(", ")}. For these, name the file in the message.`;
    }
    const then = closed.length > 0 ? ` Closed until the user's yes: ${closed.join(", ")}.` : "";
    if (who.length === 0) {
      return `In ${step_} nobody else works: you write it yourself.${then}`;
    }
    if (agent !== undefined && !who.includes(agent)) {
      return `${agent} has no work in ${step_}. Who may work now: ${who.join(", ")}.${then}`;
    }
    if (led && !opened(led, session)) {
      const { skill } = STEPS[step];
      return `Open the skill ${skill} first: it says how ${step_} works.`;
    }
    return undefined;
  };

  /** Whether the conversation opened the skill of the film's step since that step began. */
  const opened = (film: NewFilm, session: string) => {
    const { step } = film.steps.now();
    if (!step) return true;
    const { skill } = STEPS[step];
    if (step === "intent" && unled.get(session)?.opened.has(skill)) return true;
    const since = film.steps.beganAt();
    return journal
      .host(film.slug)
      .some(
        ({ seq, row }) =>
          seq > since && row.what === "opened" && row.session === session && row.skill === skill,
      );
  };

  const mayRun = (event: HostEvent & { kind: "may" }): string | undefined => {
    const { session, who, cwd, input } = event;
    const tool = event.tool.toLowerCase();
    const ours = event.agent !== undefined && /^(?:.*:)?fv-/.test(event.agent);
    const command = text(input.command);
    if (who === "main" && SHELLS.has(tool)) {
      const tools = toolsIn(command);
      if (tools) {
        return tools === "look" || !ledBy(session)?.steps.now().step
          ? undefined
          : "Only the user installs something. Suggest it: framevise suggest <tool> --why '<what it is for in this film>'";
      }
      const order = orderIn(command);
      if (order?.help) return undefined;
      const own = ledBy(session);
      // A finished film lets go: its conversation may copy it, send it or go on to other work.
      const before = own?.steps.now().step ? own : undefined;
      if (!order) {
        if (before) {
          if (readsBackground(command)) return undefined;
          return (
            `You lead the film ${before.slug} and have only these commands, one at a time: ${COMMANDS}. ` +
            "Put the user's words in single quotes. Everything else is made by your helpers."
          );
        }
        // Let through, the film would be made or shown and this conversation never lead it: the
        // user's yes would then count as nobody's. The earlier films have a `next` of their own.
        const within = ordersWithin(command).find((name) => name !== "next" || which(cwd));
        return within === undefined
          ? undefined
          : `Run framevise ${within} alone in its line, without cd, pipes or a second command. ` +
              `A film in another folder is named with --film <its folder>.`;
      }
      if (order.name === "new") {
        const [name] = order.rest;
        if (name) remembered(session).makes = name;
        return undefined;
      }
      const target =
        order.film === undefined
          ? which(cwd)
          : stepsFilm(() => films.byDir(real(resolve(cwd, order.film ?? ""))));
      if (!target) return undefined;
      if (before && before.slug !== target.slug && order.film === undefined) {
        return `This folder holds several films, and this conversation leads ${before.slug}. Say which one is meant: --film ${flag(cwd, before.dir)}`;
      }
      lead(session, target);
      return undefined;
    }
    const led = ledBy(session);
    if (who === "helper") {
      if (!led && !(ours && which(cwd))) return undefined;
      if (SHELLS.has(tool) && NOT_A_HELPERS.test(command)) {
        return "Only the Director starts a film, shows a step and writes down the user's answer. Hand back your work instead.";
      }
      const path = WRITERS.has(tool) ? pathOf(input, cwd) : undefined;
      const film = path === undefined ? undefined : holding(path);
      if (film && path !== undefined && /^(?:show|shown)$/.test(within(film, path)[0] ?? "")) {
        return "The Director writes what the user is shown. Hand back your work, and say where its files are.";
      }
      if (film && path !== undefined) return wrongFind(film, path, input);
      // Beside the film the user would never see it, and nobody would know.
      const { step } = led?.steps.now() ?? {};
      if (!led || !step || path === undefined) return undefined;
      if (step === "explore" && IS_FIND.test(path)) return saveIn(led, "finds", basename(path));
      const beside = relative(dirname(led.dir), path).split(sep);
      return OURS.has(beside[0] ?? "") ? saveIn(led, ...beside) : undefined;
    }
    if (HELPERS.has(tool)) {
      const said = text(input.prompt) || text(input.message);
      const agent = agentOf(input) || undefined;
      const to = toOf(input);
      const known =
        led && to
          ? helpersIn(journal.host(led.slug)).findLast((h) => h.id === to || h.name === to)
          : undefined;
      const maker = agent ?? known?.agent;
      if (led || agent?.startsWith("fv-") || /^\s*Video:/.test(said)) {
        const plain = !agent?.startsWith("fv-") && !/^\s*Video:/.test(said);
        if (plain && !led?.steps.now().step) return undefined;
        const wrong =
          brief(said, agent, led, session, cwd) ??
          (led ? (unnamed(said, maker) ?? tooLong(said)) : undefined);
        if (wrong || !known) return wrong;
        if (known.until === undefined && memory.sent.get(to) === said) {
          return "This helper has the same message from you already and works. It tells you by itself when it is done. Is there nothing else to do? Then end your turn now.";
        }
        memory.sent.set(to, said);
        return undefined;
      }
      return undefined;
    }
    if (led?.steps.now().step && LATER.has(tool)) {
      return "What is sent later comes as if the user had written it, so it stays closed while a film is open. Run framevise wait in the background: it ends when the user answers.";
    }
    if (led?.steps.now().step && WRITERS.has(tool)) {
      const path = pathOf(input, cwd);
      // What a series keeps for its next episodes stands beside their folders.
      if (path === join(dirname(led.dir), SERIES)) return undefined;
      const names = path === undefined ? [] : within(led, path);
      const [first = "", ...rest] = names;
      const sheet = first === "show" && rest.length === 1 && rest[0]?.endsWith(".json");
      const page = first !== "" && first !== "shown" && names.at(-1)?.endsWith(".md");
      if (sheet || page) return undefined;
      if (path !== undefined && first === "finds" && rest.length === 1) {
        return wrongFind(led, path, input);
      }
      return `You write words only: .md pages, show/<step>.json, show/ideas.json and finds/<id>.json in the folder ${led.dir}. This is work for one of your helpers.`;
    }
    return undefined;
  };

  /** What keeps a find that is about to be written from the table. */
  const wrongFind = (film: NewFilm, path: string, input: Record<string, unknown>) => {
    const [folder, name = "", ...deeper] = within(film, path);
    const content = text(input.content);
    if (folder !== "finds" || deeper.length > 0 || !name.endsWith(".json") || !content) {
      return undefined;
    }
    const { find, faults, long } = readFind(content);
    const said = faults.join(" ");
    const example = said.includes(EXAMPLE) ? "" : ` For example: ${EXAMPLE}`;
    return find && !long ? undefined : `finds/${name} was not saved: ${said}${example}`;
  };

  /** Writes down that the Director called a helper, or wrote to one that goes on. */
  const calls = ({ session, input, call }: HostEvent & { kind: "may" }) => {
    const led = ledBy(session);
    const { step } = led?.steps.now() ?? {};
    if (!led || !step) return;
    const to = toOf(input);
    const rows = journal.host(led.slug);
    const known =
      to === "" ? undefined : helpersIn(rows).findLast((h) => h.id === to || h.name === to);
    if (to !== "" && !known?.id) return;
    const name = text(input.name) || known?.name;
    const agent = known?.agent ?? (agentOf(input) || "helper");
    const task = text(input.description) || text(input.summary) || known?.task || "";
    const brief = text(input.prompt) || text(input.message);
    const brought = step === "explore" ? broughtBy(agent, task, brief) : {};
    const question =
      step === "explore" ? led.steps.questionOf(`${task}\n${brief}`, brought.from) : undefined;
    const scenes = step === "cut" ? scenesIn(brief) : [];
    const id = call ?? randomUUID();
    journal.appendHost(led.slug, {
      ...{ session, what: "called", step, at: new Date().toISOString() },
      call: id,
      agent,
      task: task.slice(0, 200),
      ...(name ? { name } : {}),
      ...(known?.id ? { helper: known.id } : {}),
      ...brought,
      ...(question ? { question } : {}),
      ...(scenes.length > 0 ? { scenes } : {}),
      ...handedIn(rows, step, { to: known?.first ?? id, agent, brief }, memory.seen),
    });
  };

  /** Remembers what a helper's tool is about to make. */
  const uses = (helper: string, { tool, input, cwd }: HostEvent & { kind: "may" }) => {
    const name = tool.toLowerCase();
    const writes = WRITERS.has(name) ? pathOf(input, cwd) : undefined;
    if (!SHELLS.has(name) && writes === undefined) return;
    const use = useOf(cwd, text(input.command), writes);
    memory.uses.set(helper, [...(memory.uses.get(helper) ?? []), use].slice(-KEPT_USES));
  };

  /** Writes down what a host told of helpers and of the Director's last words. */
  const tells = (event: HostEvent & { kind: "called" | "ended" | "rested" }) => {
    const { session } = event;
    const led = ledBy(session);
    if (!led) return;
    const at = new Date().toISOString();
    const helpers = helpersIn(journal.host(led.slug));
    const end = (who: { call?: string; helper?: string }) =>
      journal.appendHost(led.slug, { session, what: "ended", ...who, at });
    if (event.kind === "called") {
      const { call, started, ended } = event;
      if (!helpers.some((h) => h.call === call)) return;
      if (started) journal.appendHost(led.slug, { session, what: "runs", call, helper: started });
      if (ended) end({ call });
    } else if (event.kind === "ended") {
      // Hosts tell of agents of their own too, which nobody called.
      const { helper, agent } = event;
      const name = agent?.split(":").at(-1);
      if (helper && helpers.some((h) => h.id === helper || (!h.id && h.agent === name))) {
        end({ helper });
      }
    } else {
      const { text: last, running } = event;
      const ours = helpers.filter((h) => h.session === session);
      const own = ours.filter((h) => h.until === undefined);
      const { step } = led.steps.now();
      // One that came back goes on by itself when a message reached it at its end.
      for (const { id, call, agent, task, name } of step ? ours : []) {
        if (!id || !running?.some((r) => r.id === id) || own.some((h) => h.id === id)) continue;
        const again = { session, call, agent, task, step: step as StepId, at, helper: id };
        journal.appendHost(led.slug, { ...again, what: "called", ...(name ? { name } : {}) });
      }
      for (const h of running ? own : []) {
        const on = running?.some((r) => r.id === h.id || r.agent?.split(":").at(-1) === h.agent);
        if (!on) end({ call: h.call });
        else if (h.id) memory.seen.set(h.id, Date.now());
      }
      const words = last?.trim().slice(0, WORK_TEXT_MAX);
      if (words && led.steps.now().step) {
        journal.appendHost(led.slug, { session, what: "told", text: words, at });
      }
    }
  };

  const decide = (event: HostEvent): HostAnswer => {
    if (event.kind === "may") {
      if (event.helper) memory.seen.set(event.helper, Date.now());
      const deny = mayRun(event);
      if (deny !== undefined) return { deny };
      if (event.helper) uses(event.helper, event);
      if (event.who === "main" && HELPERS.has(event.tool.toLowerCase())) calls(event);
      return {};
    }
    if (event.kind === "called" || event.kind === "ended" || event.kind === "rested") {
      if (event.kind === "ended" || event.who === "main") tells(event);
      return {};
    }
    // Only the conversation the user writes in: a helper reads what the Director sent it.
    if (event.who !== "main" || event.kind === "used" || event.kind === "handed") return {};
    const { session } = event;
    if (event.kind === "opened") {
      const skill = event.skill.split(":").at(-1) ?? "";
      if (!skill.startsWith("fv-")) return {};
      const led = ledBy(session);
      if (led) journal.appendHost(led.slug, { session, what: "opened", skill });
      else remembered(session).opened.add(skill);
      return {};
    }
    const said = fromTheUser(event.text);
    if (said === undefined) return {};
    const led = ledBy(session);
    if (!led) {
      const kept = remembered(session).said;
      // Between the last row and the next, so that it is older than what is shown after it.
      kept.push({ seq: journal.lastSeq() + 0.5, text: said });
      if (kept.length > KEPT_WORDS) kept.shift();
      return {};
    }
    journal.appendHost(led.slug, { session, what: "said", text: said });
    led.steps.heard();
    if (event.reads) led.steps.timeRead();
    return { say: led.steps.now().lines.join("\n") };
  };

  /**
   * What is wrong with a find, told to whoever's hook saw it first: of one about to be written, and
   * of those a shell or another tool wrote.
   */
  const wrongFinds = (event: HostEvent): string | undefined => {
    if (event.kind !== "may" && event.kind !== "used" && event.kind !== "called") return undefined;
    const led = ledBy(event.session);
    if (event.kind === "may" && WRITERS.has(event.tool.toLowerCase())) {
      const path = pathOf(event.input, event.cwd);
      const film = path === undefined ? undefined : holding(path);
      if (!film || path === undefined || !IS_FIND.test(path)) return undefined;
      const content = text(event.input.content);
      return content ? film.steps.wrongFinds(basename(path), readFind(content).faults) : undefined;
    }
    return led?.steps.wrongFinds();
  };

  /** The framevise command that the conversation is about to run. */
  const ordered = (event: HostEvent) =>
    event.kind === "may" && SHELLS.has(event.tool.toLowerCase())
      ? orderIn(text(event.input.command))?.name
      : undefined;

  /** `decide`, and with it the user's notes to the team where the Director reads the answer. */
  const answer: Host["answer"] = (event) => {
    const { session, who, pid } = event;
    if (event.kind === "handed") {
      const led = ledBy(session);
      if (led) memory.team.handed(led, event.notes);
      return {};
    }
    const decided = decide(event);
    const wrong = decided.deny === undefined ? wrongFinds(event) : undefined;
    const said = wrong ? { ...decided, say: joined(decided.say, wrong) } : decided;
    // A helper is not the Director, and what a host drops was never handed over.
    if (who !== "main" || !event.reads) return said;
    const led = ledBy(session);
    if (!led?.steps.now().step) return said;
    if (event.kind === "rested") {
      memory.team.rests(led, session, event.closed === true, pid, event.stopped);
      changed?.(led.slug);
      return said;
    }
    memory.team.works(led, session, pid);
    changed?.(led.slug);
    if (said.deny !== undefined) return said;
    if (event.kind === "used") {
      const wrong = led.steps.wrongDraft();
      if (wrong) return { ...said, say: joined(said.say, wrong) };
    }
    const order = ordered(event);
    // The answers of these two say the time themselves.
    const letters = memory.team.hand(led, order !== "next" && order !== "show");
    if (!letters) return said;
    const { notes } = letters;
    // Read first, so that what is shown can answer it.
    if (order === "show") {
      const deny = `Nothing was shown yet, because a note came before it.\n${letters.say}\nThen run framevise show again.`;
      return { deny, notes };
    }
    return { say: joined(said.say, letters.say), notes };
  };

  const listen: Host["listen"] = async ({ session, pid, maxMs }) => {
    const led = ledBy(session);
    if (!led?.steps.now().step) return { status: "over" };
    return memory.team.listen(led, session, pid, maxMs);
  };

  return { answer, listen, which };
}

const text = (value: unknown) => (typeof value === "string" ? value : "");

/** The agent that a call of a helper names, however the host calls it. */
const agentOf = (input: Record<string, unknown>) =>
  (text(input.subagent_type) || text(input.agent)).split(":").at(-1) ?? "";

/** The helper that a message goes to again. */
const toOf = (input: Record<string, unknown>) => text(input.to) || text(input.sessionID);

const joined = (first: string | undefined, then: string) => (first ? `${first}\n${then}` : then);

/** The real path of `path`, or `path` itself where it cannot be told. */
function real(path: string): string {
  try {
    return realTarget(path);
  } catch {
    return path;
  }
}

/** The file a writing tool names, however the host calls it. */
function pathOf(input: Record<string, unknown>, cwd: string): string | undefined {
  const given =
    text(input.file_path) || text(input.filePath) || text(input.notebook_path) || text(input.path);
  return given === "" ? undefined : real(resolve(cwd, given));
}

/** The names from the film's folder down to `path`; none when it lies elsewhere. */
function within(film: NewFilm, path: string): string[] {
  return inside(film.dir, path) ? relative(film.dir, path).split(sep) : [];
}

/** The folders of a film that its helpers fill while nothing else is there yet. */
const OURS = new Set(["tried", "research"]);

const saveIn = (film: NewFilm, ...names: string[]) =>
  `What is made for this video is saved in its own folder: ${join(film.dir, ...names)}`;

const IS_FIND = /[\\/]finds[\\/][^\\/]+\.json$/;

/** How the film at `dir` is named from `cwd`. */
const flag = (cwd: string, dir: string) => (dirname(dir) === real(cwd) ? basename(dir) : dir);
