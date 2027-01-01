/**
 * framevise in OpenCode: this file tells the framevise command what happens in a conversation with
 * the Director, and does what it answers. The rules are not here: `framevise hook guard` has them.
 * It touches no other conversation. `framevise uninstall` takes the file out again.
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

const CLI = "framevise";
/** Whether it stands beside the user's own plugins, for all their projects. */
const EVERYWHERE = false;

const FILE = ".opencode/plugins/fv-plugin.js";
const DIRECTOR = "fv-director";
const ASK_MS = 15_000;
/** How long after an engine that went away it is asked again. */
const AGAIN_MS = 2_000;
/** How long the Director is held when it asks a helper at work for the same again. */
const HOLD_MS = 30_000;

/** What the rules ask about; everything else only tells that the Director goes on. */
const ASKED = new Set([
  ...["shell", "write", "edit", "patch", "subagent"],
  ...["automation_create", "automation_update", "opencode_session_prompt"],
]);

const step = {
  type: "string",
  enum: ["intent", "explore", "plan", "looks", "moment", "cut"],
};
const words = { type: "string", description: "The user's exact words" };
const object = (properties, required = Object.keys(properties)) => ({
  ...{ type: "object", properties, required, additionalProperties: false },
});

/** The Director's own tools: each is one framevise command. */
const TOOLS = {
  framevise_next: {
    description: "Says the one thing to do now in the film. Call it first, and after every answer.",
    input: object({}),
    args: () => ["next"],
  },
  framevise_show: {
    description: "Shows the user a step in the app. Write show/<step>.json first.",
    input: object({ step }),
    args: (input) => ["show", input.step],
  },
  framevise_yes: {
    description: "Writes down the user's yes to a step, when they gave it here in the chat.",
    input: object({ step, words, pick: { type: "string", description: "The id they chose" } }, [
      ...["step", "words"],
    ]),
    args: (input) => [
      ...["yes", input.step, input.words],
      ...(input.pick ? ["--pick", input.pick] : []),
    ],
  },
  framevise_change: {
    description: "Writes down that the user wants a step changed, when they said it in the chat.",
    input: object({ step, words }),
    args: (input) => ["change", input.step, input.words],
  },
  framevise_answer: {
    description: "Answers the user in the app. It shows no step.",
    input: object(
      {
        words: { type: "string", description: "What you say to them" },
        note: { type: "string", description: "The id of the message you answer" },
        now: { type: "boolean", description: "They wished for something, and it is made now" },
      },
      ["words"],
    ),
    args: (input) => [
      ...["answer", ...(input.note ? [input.note] : []), input.words],
      ...(input.now ? ["--now"] : []),
    ],
  },
};

const quoted = (word = "") =>
  /^[\w./-]+$/.test(word) ? word : `'${String(word).replaceAll("'", "'\\''")}'`;

const parsed = (text) => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};

/** What runs now: none of it goes on without OpenCode. */
const running = new Set();
process.once("exit", () => {
  for (const child of running) child.kill();
});

/** Runs the framevise command; `ended` never fails, and has no text where it could not run. */
function start(args, cwd, input = "") {
  const child = spawn(CLI, args, { cwd, stdio: ["pipe", "pipe", "pipe"] });
  running.add(child);
  const ended = new Promise((settle) => {
    const done = (how) => {
      running.delete(child);
      settle(how);
    };
    let out = "";
    let errors = "";
    child.stdout.on("data", (data) => {
      out += data;
    });
    child.stderr.on("data", (data) => {
      errors += data;
    });
    child.on("error", () => done({ code: 127, out: "", errors: `${CLI} could not be run` }));
    child.on("close", (code) => done({ code, out, errors }));
  });
  child.stdin.on("error", () => {});
  child.stdin.end(input);
  return { ended, stop: () => child.kill() };
}

/** What the engine says of `event`; nothing where nobody can say. */
async function ask(event) {
  const one = start(["hook", "guard"], event.cwd, JSON.stringify(event));
  const late = setTimeout(one.stop, ASK_MS);
  const { out } = await one.ended;
  clearTimeout(late);
  return parsed(out) ?? {};
}

/** What the engine says of a wait in the background, which nobody starts here. */
const WAITS = [
  /(?:\b(?:Now run|Run|Then run|Answer first\. Then run) )framevise wait(?: --notes)? in the background[^.:]*(?::[^.]*)?\.\s*/g,
  /Here it does not come by itself: keep framevise wait --notes running[^.]*\.\s*/g,
  /Is no framevise wait running\? Start it again in the background:[^.]*\.\s*/g,
  /A framevise wait that runs goes on\.\s*/g,
  /framevise wait, in the background, ends when[^.]*\.\s*/g,
];

/** The engine's words as they hold in OpenCode, where the user's answer comes by itself. */
function here(text) {
  const kept = WAITS.reduce((left, wait) => left.replace(wait, ""), text).trim();
  return kept === text.trim()
    ? text
    : `${kept}\nWhat the user answers or writes in the app comes to you by itself.`;
}

/** What a tool of ours answers: without a film, `next` says how one begins. */
function saidBy(name, text) {
  const nothing = name === "framevise_next" && /start a film with framevise new/.test(text);
  return nothing
    ? "No video is open here yet. To make a new one: load the skill fv-intent, then run framevise new <short-name> alone in the shell. Then call framevise_next again."
    : here(text);
}

/** The framevise command that a shell line runs, with the film it names. */
function orderOf(line) {
  const name = /^\s*(?:\S*\/)?(?:framevise|fv)\s+([a-z]+)/.exec(line)?.[1];
  const film = /--film[= ]\s*(?:'([^']+)'|"([^"]+)"|(\S+))/.exec(line);
  return name && { name, film: film?.[1] ?? film?.[2] ?? film?.[3] };
}

/** The questions that one use of a tool asks: a patch may write several files. */
function questions(tool, input, lead) {
  const own = TOOLS[tool];
  if (own) {
    const args = [...own.args(input), ...(lead.dir ? ["--film", lead.dir] : [])];
    return [{ tool: "shell", input: { command: ["framevise", ...args].map(quoted).join(" ") } }];
  }
  if (!ASKED.has(tool)) return [];
  if (tool !== "patch") return [{ tool, input }];
  const named = /^\*\*\* (?:(?:Add|Update|Delete) File|Move to): (.+)$/gm;
  const paths = [...String(input.patchText ?? "").matchAll(named)].map(([, path]) => path.trim());
  return paths.length > 0 ? paths.map((path) => ({ tool, input: { path } })) : [{ tool, input }];
}

/** The parts of a tool's answer, and its text. */
const partsOf = ({ content = [] } = {}) =>
  typeof content === "string" ? [{ type: "text", text: content }] : content;
const textOf = (result) =>
  partsOf(result)
    .map(({ text = "" }) => text)
    .join("\n");

/** The step the film is in, in few words, for every request. */
function stepNow({ now, told }) {
  if (!now) return told ?? "No film is open in this conversation yet.";
  if (!now.step) return `Film ${now.film}: finished.`;
  const name = `Film ${now.film}, in ${now.dir}. Open step: ${now.name}.`;
  if (now.state === "waiting") return `${name} It was shown and waits for the user's answer.`;
  return [
    name,
    now.state === "changes" ? "The user wants it changed." : "",
    now.skill ? `Its skill: ${now.skill}.` : "",
    now.who.length > 0
      ? `Who may work now: ${now.who.join(", ")}.`
      : "You write it yourself; nobody else works.",
    now.closed.length > 0 ? `Closed until the user's yes: ${now.closed.join(", ")}.` : "",
  ]
    .filter(Boolean)
    .join(" ");
}

const guide = (lead) => `# Your film now
${stepNow(lead)}

- Not sure what to do? Call framevise_next. It says the one thing to do now.
- When a tool is refused, do what the refusal says. Do not send the same call again.
- Start a helper with subagent. To go on with one, call subagent again with its sessionID.
- The user's answer, their notes and the work of helpers come to you by themselves. When there is nothing to do until then, end your turn. Never run framevise wait.`;

/** A fault in here must never stop a conversation: then it goes on as if this file were not there. */
const safely = (run) => async (event) => {
  try {
    await run(event);
  } catch {}
};

const listed = (title, items) =>
  `# ${title}\n${items.map(({ id, description }) => `- ${id}: ${description}`).join("\n")}`;

/** Whether the project brings this plugin itself: then that one does the work. */
function projectHasIt(from) {
  for (let dir = from; ; dir = dirname(dir)) {
    if (existsSync(join(dir, FILE))) return true;
    if (dirname(dir) === dir) return false;
  }
}

async function setup(ctx) {
  const home = ctx.location.directory;
  if (EVERYWHERE && projectHasIt(home)) return;

  /** The conversations with the Director, by their id. */
  const leads = new Map();
  /** The conversation that started each helper. */
  const parents = new Map();
  /** Who answers in a conversation where OpenCode took its default agent and does not say so. */
  const answering = new Map();
  /** What was written in a conversation before OpenCode said which agent answers in it. */
  const unsaid = new Map();
  /** Helpers that came to rest while a command of theirs still runs. */
  const busy = new Set();
  /** What an answer to `may` brought, until the tool has one to put it in; null: it was refused. */
  const held = new Map();
  /** What a helper was told last, by its conversation. */
  const sent = new Map();
  /** Lets each Director go on that was held while its helper works. */
  const waits = new Set();

  const leadOf = (id, cwd) => {
    const lead = leads.get(id) ?? { id, cwd, given: new Set(), told: undefined, order: undefined };
    leads.set(id, lead);
    return lead;
  };

  /** The Director's conversation that `sessionID` belongs to, and the helper in it. */
  async function whose(sessionID, agent) {
    let root = sessionID;
    while (parents.has(root)) root = parents.get(root);
    let session = await ctx.session.get({ sessionID: root });
    while (session.parentID) {
      parents.set(root, session.parentID);
      root = session.parentID;
      session = await ctx.session.get({ sessionID: root });
    }
    const helper = root === sessionID ? undefined : sessionID;
    if (!helper && agent) answering.set(root, agent);
    const lead = (helper ? undefined : agent) ?? session.agent ?? answering.get(root);
    if (lead !== DIRECTOR || session.location.directory !== home) return undefined;
    return { lead: leadOf(root, home), helper, agent: agent ?? (helper ? undefined : lead) };
  }

  const event = ({ lead, helper, agent }, more) => ({
    ...{ session: lead.id, who: helper ? "helper" : "main", cwd: lead.cwd, pid: process.pid },
    ...(agent ? { agent } : {}),
    ...(helper ? { helper } : { reads: true }),
    ...more,
  });

  /** Runs what is told of one conversation in its order. */
  const inOrder = (lead, tell) => {
    lead.order = Promise.resolve(lead.order)
      .then(tell)
      .catch(() => {});
    return lead.order;
  };

  /** Tells that the Director has these notes. */
  const handed = async (lead, notes) => {
    if (!notes) return;
    for (const id of notes) lead.given.add(id);
    await ask(event({ lead }, { kind: "handed", notes }));
  };

  /** Brings `say` into the Director's conversation, which wakes it; notes it has already are left. */
  const bring = async (lead, { say, notes }) => {
    const known = notes?.every((id) => lead.given.has(id));
    if (say && !known && (await whose(lead.id))) {
      const text = `<framevise>\n${here(say)}\n</framevise>`;
      await ctx.session.synthetic({ sessionID: lead.id, text, description: "From framevise" });
    }
    await handed(lead, notes);
  };

  /** Reads which step the film is in, and waits for the user's answer where it was shown. */
  const look = async (lead, film = lead.dir) => {
    // With a role it only looks: what the Director has to be told is still told.
    const args = ["next", "--json", "--role", DIRECTOR, ...(film ? ["--film", film] : [])];
    const now = parsed((await start(args, lead.cwd).ended).out);
    if (!now?.lines) return;
    Object.assign(lead, { now, dir: now.dir });
    if (now.state === "waiting") awaits(lead);
    else stopAnswer(lead);
  };

  const awaits = async (lead) => {
    if (lead.answer) return;
    const one = start(["wait", "--json", "--film", lead.dir], lead.cwd);
    lead.answer = one;
    const { out } = await one.ended;
    if (lead.answer !== one) return;
    lead.answer = undefined;
    const answer = parsed(out);
    // Written down in the chat, it is known there already.
    if (answer?.verdict) {
      await look(lead);
      await bring(lead, { say: [...answer.lines, "Now call framevise_next."].join("\n") });
    } else {
      // Notes come from the listener or with the next tool, and an engine may be started again.
      setTimeout(() => look(lead).catch(() => {}), AGAIN_MS).unref();
    }
  };

  const stopAnswer = (lead) => {
    lead.answer?.stop();
    lead.answer = undefined;
  };

  /** Holds while the Director rests, until the user writes in the app. */
  const listens = async (lead) => {
    if (lead.listener) return;
    const asked = JSON.stringify({ session: lead.id, pid: process.pid });
    const one = start(["hook", "listen"], lead.cwd, asked);
    lead.listener = one;
    const { out } = await one.ended;
    if (lead.listener === one) lead.listener = undefined;
    const answer = parsed(out);
    if (answer?.status === "notes") await bring(lead, answer);
  };

  /** At work again. A listener that came to the engine after this would say that he rests. */
  const wakes = (lead) => {
    lead.rests = false;
    lead.listener?.stop();
    lead.listener = undefined;
  };

  const rests = async (lead) => {
    const messages = await ctx.session.context({ sessionID: lead.id });
    const last = messages.findLast(({ type }) => type === "assistant");
    const words = textOf({ content: last?.content?.filter((part) => part.type === "text") });
    const { stopped } = lead;
    const text = stopped ? undefined : words;
    const helpers = lead.helpers;
    lead.helpers = undefined;
    lead.rests = true;
    const told = {
      ...(text ? { text } : {}),
      ...(stopped ? { stopped } : {}),
      ...(helpers ? { running: helpers } : {}),
    };
    await ask(event({ lead }, { kind: "rested", ...told }));
    // Not awaited: it holds until there is something.
    if (lead.rests) listens(lead).catch(() => {});
  };

  const closes = async (lead) => {
    leads.delete(lead.id);
    stopAnswer(lead);
    await ask(event({ lead }, { kind: "rested", running: [], closed: true }));
    lead.listener?.stop();
  };

  /** Tells what the user wrote, and reads which film they mean. */
  const says = async (me, text) => {
    const { lead } = me;
    wakes(lead);
    const answer = await ask(event(me, { kind: "said", text }));
    const [first = ""] = (answer.say ?? "").split("\n");
    const slug = /^Video ([\w-]+)\./.exec(first)?.[1];
    if (slug && !lead.now) {
      // OpenCode was started again: the engine knows which film this conversation leads.
      lead.told = first;
      const dir = join(lead.cwd, slug);
      await look(lead, existsSync(dir) ? dir : undefined);
      if (lead.now?.film !== slug) Object.assign(lead, { now: undefined, dir: undefined });
    }
    if (answer.notes) await bring(lead, answer);
  };

  await ctx.tool.transform((editor) => {
    for (const [name, { description, input, args }] of Object.entries(TOOLS)) {
      editor.add({
        ...{ name, description, input, options: { codemode: false } },
        execute: async (given, { sessionID }) => {
          const lead = leads.get(sessionID);
          const film = lead?.dir ? ["--film", lead.dir] : [];
          const { out, errors } = await start([...args(given), ...film], lead?.cwd ?? home).ended;
          return { content: saidBy(name, `${out}${errors}`.trim()) };
        },
      });
    }
  });

  const prompted = async ({ sessionID, prompt, metadata }) => {
    // What another conversation sends is not the user's.
    if (metadata?.sessionOrigin || !prompt.text.trim()) return;
    const me = await whose(sessionID);
    letGo();
    if (me && !me.helper) return says(me, prompt.text);
    const { agent, parentID } = await ctx.session.get({ sessionID });
    if (!agent && !parentID) unsaid.set(sessionID, prompt.text);
  };

  /** Holds until a helper has ended or the user writes in the chat, at most `HOLD_MS`. */
  const somethingHappens = () =>
    new Promise((go) => {
      const timer = setTimeout(go, HOLD_MS);
      timer.unref();
      waits.add(() => {
        clearTimeout(timer);
        go();
      });
    });
  const letGo = () => {
    for (const go of waits) go();
    waits.clear();
  };

  /** Why this use of a tool may not be, or undefined. */
  const refusal = async (call) => {
    const me = await whose(call.sessionID, call.agent);
    if (!me) return;
    const { lead } = me;
    const input = call.input ?? {};
    const cwd = typeof input.workdir === "string" ? resolve(lead.cwd, input.workdir) : lead.cwd;
    const order = call.tool === "shell" && orderOf(input.command ?? "");
    const mine = !me.helper && (order?.name ?? TOOLS[call.tool]?.args(input)[0]);
    // The answer that is about to be written down here needs nobody to wait for it.
    if (mine === "yes" || mine === "change") stopAnswer(lead);
    let refused;
    for (const question of questions(call.tool, input, lead)) {
      const asked = event(me, { kind: "may", ...question, call: call.id, cwd });
      if (call.codemode) delete asked.reads;
      const answer = await ask(asked);
      if (answer.deny) {
        refused = answer.deny;
        await handed(lead, answer.notes);
        break;
      }
      if (answer.say) held.set(call.id, answer);
    }
    const helper = call.tool === "subagent" && input.sessionID;
    if (helper && !refused) sent.set(helper, input.prompt);
    // A small model asks every two seconds whether the work is done. Held, it waits.
    else if (helper && sent.get(helper) === input.prompt) await somethingHappens();
    if (!refused && mine === "wait") {
      refused =
        "The user's answer and their notes come to you by themselves here. Do not wait: when there is nothing else to do, end your turn.";
    }
    return refused;
  };

  /** What the engine is told of a tool that has run; undefined for a helper's. */
  const ran = (call) => {
    const done = call.status === "completed";
    const output = done ? call.result.output : undefined;
    if (call.tool === "subagent") {
      const started = output?.sessionID;
      return { kind: "called", call: call.id, ended: !done, ...(started ? { started } : {}) };
    }
    if (call.tool === "skill" && done && call.input?.id) {
      return { kind: "opened", skill: call.input.id };
    }
    if (call.tool === "question" && done) {
      const text = (output?.answers ?? []).flat().filter(Boolean).join("\n");
      if (text) return { kind: "said", text };
    }
    return { kind: "used" };
  };

  const answered = async (call) => {
    const brought = held.get(call.id);
    held.delete(call.id);
    if (brought === null) return;
    const me = await whose(call.sessionID, call.agent);
    if (!me || me.helper) return;
    const { lead } = me;
    const order = call.tool === "shell" ? orderOf(call.input?.command ?? "") : undefined;
    if (order || TOOLS[call.tool]) {
      const made = order?.name === "new" && /^Made in (.+)\.$/m.exec(textOf(call.result))?.[1];
      await look(lead, made || (order?.film && resolve(lead.cwd, order.film)) || undefined);
    }
    if (order && call.status === "completed") {
      const content = partsOf(call.result).map((part) =>
        part.type === "text" ? { ...part, text: here(part.text) } : part,
      );
      call.result = { ...call.result, content };
    }
    const told = event(me, ran(call));
    if (call.codemode) {
      // A program reads this answer and not the Director: its notes come with the next one.
      delete told.reads;
      if (told.kind !== "used") await ask(told);
      return;
    }
    const answer = await ask(told);
    const again = brought?.notes?.every((id) => answer.notes?.includes(id));
    const says = [again ? undefined : brought?.say, answer.say].filter(Boolean).join("\n");
    const notes = [...new Set([...(brought?.notes ?? []), ...(answer.notes ?? [])])];
    if (says) {
      const text = `<framevise>\n${here(says)}\n</framevise>`;
      if (call.status === "completed") {
        call.result = {
          ...call.result,
          content: [...partsOf(call.result), { type: "text", text }],
        };
      } else call.error.message += `\n${text}`;
    }
    if (notes.length > 0) inOrder(lead, () => handed(lead, notes));
  };

  const idles = async ({ sessionID, background }) => {
    const me = await whose(sessionID);
    if (!me) return;
    const own = background.filter((one) => one.sessionID === sessionID);
    if (me.helper) {
      if (own.length > 0) busy.add(sessionID);
      else busy.delete(sessionID);
    } else {
      me.lead.helpers = own.flatMap((one) =>
        one.kind === "subagent" ? [{ id: one.childSessionID, agent: one.agent }] : [],
      );
    }
  };

  /** What everyone else must not see goes, and the Director reads which step is open. */
  const shape = async (request) => {
    const me = await whose(request.sessionID, request.agent);
    if (!me || me.helper) for (const name of Object.keys(TOOLS)) delete request.tools[name];
    const first = unsaid.get(request.sessionID);
    unsaid.delete(request.sessionID);
    if (!me) return;
    if (first && !me.helper) await says(me, first);
    const ours = request.agent.startsWith("fv-");
    const texts = me.helper ? [] : [guide(me.lead)];
    if (EVERYWHERE && ours) {
      // For every other agent they are hidden.
      const team = (await ctx.agent.list()).data.filter(
        ({ id, mode }) => id.startsWith("fv-") && mode === "subagent",
      );
      const skills = (await ctx.skill.list()).data.filter(({ id }) => id.startsWith("fv-"));
      if (!me.helper) texts.unshift(listed("Your helpers, for subagent", team));
      texts.unshift(listed("Skills for films, for skill", skills));
    }
    if (texts.length > 0) request.system.push({ type: "text", text: texts.join("\n\n") });
  };

  await ctx.session.hook("prompt", safely(prompted));
  await ctx.session.hook("experimental.idle", safely(idles));
  for (const name of ["context", "compaction", "generate"]) {
    await ctx.session.hook(name, safely(shape));
  }
  await ctx.tool.hook("execute.after", safely(answered));
  await ctx.tool.hook("execute.before", async (call) => {
    const refused = await refusal(call).catch(() => undefined);
    if (!refused) return;
    held.set(call.id, null);
    throw new Error(here(refused));
  });

  const happened = async ({ type, data }) => {
    const { sessionID } = data;
    if (type === "session.deleted") {
      const lead = leads.get(sessionID);
      return lead && inOrder(lead, () => closes(lead));
    }
    const me = await whose(sessionID);
    if (!me) return;
    const { lead, helper } = me;
    if (type !== "session.execution.started") letGo();
    if (!helper) {
      // Why OpenCode stopped the Director, for the user who only looks at the app.
      const why = data.error?.message || "the model gave no answer";
      lead.stopped = type === "session.execution.failed" ? why : undefined;
    }
    if (type === "session.execution.started") {
      if (helper || !lead.rests) return;
      wakes(lead);
      return inOrder(lead, async () => bring(lead, await ask(event(me, { kind: "used" }))));
    }
    if (!helper) return inOrder(lead, () => rests(lead));
    if (!busy.has(helper)) return inOrder(lead, () => ask(event(me, { kind: "ended" })));
  };

  const ends = new AbortController();
  const types = [
    ...["started", "succeeded", "failed", "interrupted"].map((end) => `session.execution.${end}`),
    "session.deleted",
  ];
  const follow = async () => {
    while (!ends.signal.aborted) {
      try {
        for await (const one of ctx.event.subscribe({ types, signal: ends.signal })) {
          // One that fails, such as of a conversation that is gone, must not end the others.
          await happened(one).catch(() => {});
        }
      } catch {}
      await new Promise((go) => setTimeout(go, AGAIN_MS).unref());
    }
  };
  follow();

  return () => {
    ends.abort();
    letGo();
    for (const lead of leads.values()) {
      stopAnswer(lead);
      lead.listener?.stop();
    }
  };
}

export default { id: EVERYWHERE ? "framevise.user" : "framevise", setup };
