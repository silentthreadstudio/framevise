/**
 * The tools a film could need and that are not on this computer: what the Director reads of them,
 * and the one he suggests to the user. A suggestion and what became of it are rows of the film's
 * journal, so both outlive the engine; whether the tool is there comes from the tools themselves.
 * Nothing here installs: that is the user's press alone.
 */
import {
  STEP_IDS,
  type StepId,
  SUGGEST_WHY_MAX,
  TextLine,
  type Tool,
  type ToolId,
  type ToolSuggest,
} from "@framevise/spec";
import type { Journal } from "../journal/index.ts";
import { RefusalError } from "../process/refusal.ts";
import { STEPS } from "./order.ts";

const refuse = (message: string) => new RefusalError({ error: "validation", message });
const early = (message: string) => new RefusalError({ error: "out_of_order", message });

const MARK = "tool-";
/** Whether `id`, among those of the notes, says what became of a suggested tool. */
export const isToolMark = (id: string): boolean => id.startsWith(MARK);

export interface Suggests {
  /** What was found now of `tools`; `ended`: an install of theirs has just ended. */
  saw(tools: readonly Tool[], ended?: boolean): void;
  /** What `step` could need and is not here, in one line; none while nothing was looked for. */
  lacks(film: string, step: StepId): string[];
  /** The last suggestion and how it stands. */
  of(film: string): ToolSuggest | undefined;
  /** The `seq` of the suggestion that still waits for the user or its install. */
  waits(film: string): number | undefined;
  /** What became of the last one, for the Director, with the id it is marked as read by. */
  outcome(film: string): { say: string; mark: string } | undefined;
  /** Writes one down; `tools`: as they were found just now. */
  suggest(film: string, tools: readonly Tool[], id: string, why: string): ToolSuggest;
  /** The user's no. */
  decline(film: string, tool: ToolId): ToolSuggest;
}

export interface SuggestsOptions {
  journal: Journal;
  /** The new films there are. */
  films: () => string[];
  /** An install that `film` waits for has begun or stopped, which no row says. */
  changed: (film: string) => void;
  /** The Director of `film` has something to hear. */
  tell: (film: string) => void;
}

export function openSuggests({ journal, films, changed, tell }: SuggestsOptions): Suggests {
  /** The tools as they were found last. */
  const known = new Map<ToolId, Tool>();
  const nameOf = (id: ToolId) => known.get(id)?.name ?? id;

  /** The last suggestion as it was written down, and what became of it. */
  const last = (film: string) => {
    const rows = journal.host(film);
    const at = rows.findLastIndex(({ row }) => row.what === "suggested");
    const { seq, row } = rows[at] ?? {};
    if (seq === undefined || row?.what !== "suggested") return undefined;
    const ended = rows
      .slice(at + 1)
      .flatMap(({ seq, row }) => (row.what === "settled" ? [{ seq, ...row }] : []))
      .at(-1);
    return { seq, row, ended };
  };

  const of: Suggests["of"] = (film) => {
    const one = last(film);
    if (!one) return undefined;
    const { session: _, what: __, ...said } = one.row;
    const over = one.ended?.state === "ready" || one.ended?.state === "declined";
    const installs = known.get(said.tool)?.state === "installing";
    return {
      ...said,
      state: !over && installs ? "installing" : (one.ended?.state ?? "open"),
    };
  };

  const settle = (film: string, tool: ToolId, state: "ready" | "failed" | "declined", why = "") =>
    journal.appendHost(film, {
      ...{ session: "", what: "settled", tool, state, at: new Date().toISOString() },
      ...(why ? { why } : {}),
    });

  const declined = (film: string, tool: ToolId) =>
    journal
      .host(film)
      .some(({ row }) => row.what === "settled" && row.tool === tool && row.state === "declined");

  const saw: Suggests["saw"] = (tools, ended = false) => {
    const news = tools.filter((t) => ended || known.get(t.id)?.state !== t.state);
    for (const tool of tools) known.set(tool.id, tool);
    if (news.length === 0) return;
    for (const film of films()) {
      const one = last(film);
      const tool = one && news.find((t) => t.id === one.row.tool);
      if (!tool || one.ended?.state === "ready" || one.ended?.state === "declined") continue;
      if (tool.state === "ready") settle(film, tool.id, "ready");
      else if (tool.state === "failed" && ended) settle(film, tool.id, "failed", tool.why);
      else {
        changed(film);
        continue;
      }
      tell(film);
    }
  };

  const waits: Suggests["waits"] = (film) => {
    const state = of(film)?.state;
    return state === "open" || state === "installing" ? last(film)?.seq : undefined;
  };

  return {
    ...{ saw, of, waits },
    lacks: (film, step) => {
      const missing = STEPS[step].tools.flatMap((id) => {
        const tool = known.get(id);
        return tool && tool.state !== "ready" ? [tool] : [];
      });
      if (missing.length === 0) return [];
      const waiting = waits(film) === undefined ? undefined : of(film)?.tool;
      const names = missing.map(({ id, name, state }) => {
        if (state === "installing") return `${name} (being installed now)`;
        if (declined(film, id)) return `${name} (the user said no to it)`;
        return id === waiting ? `${name} (suggested, no answer yet)` : name;
      });
      return [
        `Not on this computer: ${names.join(", ")}. Promise nothing that needs ` +
          `${names.length > 1 ? "them" : "it"}: the skill fv-tools says what to do.`,
      ];
    },
    outcome: (film) => {
      const one = last(film);
      if (!one?.ended) return undefined;
      const { seq, tool, state, why } = one.ended;
      const name = nameOf(tool);
      const says = {
        ready: `${name} is installed and ready. Make now what you suggested it for: "${one.row.why}"`,
        failed: `${name} could not be installed${why ? `: ${why}` : "."} The user sees it and can try again. Go on without it until then.`,
        declined: `The user said no to ${name}, and that stands for this film. Go on without it.`,
      };
      return { say: `Video ${film}: ${says[state]}`, mark: `${MARK}${seq}` };
    },
    suggest: (film, tools, id, why) => {
      const used = STEP_IDS.flatMap((step) => STEPS[step].tools);
      const tool = tools.find((t) => t.id === id);
      if (!tool || !used.includes(tool.id)) {
        const ids = tools.filter((t) => used.includes(t.id)).map((t) => t.id);
        throw refuse(
          `${tool ? `No new film uses ${tool.name}` : `There is no tool ${id}`}. What can be suggested: ${ids.join(", ")}.`,
        );
      }
      const { name } = tool;
      const line = TextLine.max(SUGGEST_WHY_MAX).safeParse(why.trim());
      if (!line.success) {
        throw refuse(
          `Say what ${name} is for in this film in one line of at most ${SUGGEST_WHY_MAX} letters.`,
        );
      }
      if (tool.state === "ready") throw refuse(`${name} is on this computer already: use it.`);
      if (declined(film, tool.id)) {
        throw early(`The user said no to ${name} for this film. Go on without it.`);
      }
      const before = of(film);
      if (before && waits(film) !== undefined) {
        const is = before.state === "installing" ? "is being installed" : "waits for the user";
        throw early(`${nameOf(before.tool)} ${is}: one suggestion at a time.`);
      }
      if (before?.state === "failed" && before.tool === tool.id) {
        throw early(`${name} could not be installed. The user sees it and can try again.`);
      }
      if (!tool.install && tool.state !== "installing") {
        throw refuse(
          [`framevise cannot install ${name} here, so there is nothing to press.`, tool.blocked]
            .concat(`Tell the user in the chat, with its page: ${tool.site}`)
            .filter(Boolean)
            .join(" "),
        );
      }
      const by = tool.fetch?.by ?? tool.by;
      const row = {
        ...{ tool: tool.id, why: line.data },
        ...(tool.size ? { size: tool.size } : {}),
        ...(by ? { by } : {}),
        at: new Date().toISOString(),
      };
      journal.appendHost(film, { session: "", what: "suggested", ...row });
      return of(film) ?? { ...row, state: "open" };
    },
    decline: (film, tool) => {
      const now = of(film);
      if (now?.tool !== tool || (now.state !== "open" && now.state !== "failed")) {
        throw early(
          now?.tool === tool && now.state === "installing"
            ? `${nameOf(tool)} is being installed: stop that first.`
            : "This suggestion does not wait for an answer any more.",
        );
      }
      settle(film, tool, "declined");
      tell(film);
      return { ...now, state: "declined" };
    },
  };
}
