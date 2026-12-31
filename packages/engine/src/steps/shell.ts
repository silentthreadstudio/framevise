/**
 * Reads a shell line far enough to say that it is one `framevise` command and nothing else. What
 * cannot be read so is no such command.
 */

/** The Director's commands. */
export const DIRECTOR = [
  "new",
  "next",
  "show",
  "yes",
  "change",
  "wait",
  "answer",
  "suggest",
] as const;

/**
 * Whether `line` is `framevise tools` alone, which only looks, or would install something. It is
 * none of the Director's orders: it is about no film, so whoever runs it leads none by it.
 */
export function toolsIn(line: string): "look" | "install" | undefined {
  const [program = "", name, ...args] = plainWords(line.replace(ERRORS_TOO, "")) ?? [];
  if (!/^(?:.*\/)?(?:framevise|fv)$/.test(program) || name !== "tools") return undefined;
  return args.every((arg) => arg.startsWith("-")) ? "look" : "install";
}

/**
 * Whether `line` only reads what a command in the background printed, such as `framevise wait` that
 * brought an answer: some conversations read it so, with the path Claude Code gave them.
 */
export function readsBackground(line: string): boolean {
  const [program = "", ...args] = plainWords(line.replace(ERRORS_TOO, "")) ?? [];
  if (!/^(?:cat|head|tail)$/.test(program)) return false;
  const files = args.filter((arg) => !/^-?\d+$|^-[nc]\d*$/.test(arg));
  const [file = "", more] = files;
  return more === undefined && /^\/.*\/tasks\/\w+\.output$/.test(file) && !file.includes("/../");
}

/** The words of a plain command; undefined when a shell would do more than run one program. */
export function plainWords(line: string): string[] | undefined {
  const words: string[] = [];
  let word: string | undefined;
  let quote: "'" | '"' | undefined;
  const text = line.trim();
  for (let i = 0; i < text.length; i++) {
    const c = text[i] as string;
    if (quote === "'") {
      if (c === "'") quote = undefined;
      else word += c;
      continue;
    }
    // Both quoted in " " and bare, these run a program or read a variable's flags.
    if (c === "`" || (c === "$" && /[({]/.test(text[i + 1] ?? ""))) return undefined;
    if (c === "\\") {
      i++;
      if (text[i] !== "\n") word = (word ?? "") + (text[i] ?? "");
      continue;
    }
    if (quote === '"') {
      if (c === '"') quote = undefined;
      else word += c;
      continue;
    }
    if (c === "'" || c === '"') {
      quote = c;
      word ??= "";
    } else if (/[;&|<>()\n]/.test(c)) return undefined;
    else if (/\s/.test(c)) {
      if (word !== undefined) words.push(word);
      word = undefined;
    } else word = (word ?? "") + c;
  }
  if (quote) return undefined;
  if (word !== undefined) words.push(word);
  return words;
}

/** An ending that only says where the errors go: the command is still that one command. */
const ERRORS_TOO = /\s+2>\s*(?:&1|\/dev\/null)\s*$/;

/** What a shell takes before a program without running another. */
const BEFORE = /^(?:[A-Za-z_]\w*=\S*|time|command|exec|env|nohup|then|do|else|if|while|!|\{)$/;

/**
 * The Director's commands that `line` runs among others, as far as it can be read: what stands in
 * quotes, such as the message of a commit, runs nothing.
 */
export function ordersWithin(line: string): string[] {
  const bare = line
    .replace(/\\[\s\S]/g, " ")
    .replace(/'[^']*'|"[^"]*"/g, (quoted) =>
      /[\s;&|()]/.test(quoted) ? "_" : quoted.slice(1, -1),
    );
  return bare.split(/[;&|\n()`]+/).flatMap((part) => {
    const words = part.trim().split(/\s+/);
    while (BEFORE.test(words[0] ?? "")) words.shift();
    const [program = "", name] = words;
    if (!/^(?:.*\/)?(?:framevise|fv)$/.test(program)) return [];
    return DIRECTOR.some((d) => d === name) ? [name as string] : [];
  });
}

export interface Order {
  name: (typeof DIRECTOR)[number];
  /** The words after the command that are no option. */
  rest: string[];
  /** What `--film` names. */
  film?: string;
  /** It only asks how the command is used. */
  help?: true;
}

/** Options of these commands that take a word. */
const TAKES = new Set([
  "--film",
  "--title",
  "--after",
  "--pick",
  "--size",
  "--dir",
  "--format",
  "--idea",
  "--ideas",
  "--why",
]);

/** The Director's command in `line`, or undefined when it is none or more than one. */
export function orderIn(line: string): Order | undefined {
  const [program = "", name, ...args] = plainWords(line.replace(ERRORS_TOO, "")) ?? [];
  if (!/^(?:.*\/)?(?:framevise|fv)$/.test(program)) return undefined;
  const known = DIRECTOR.find((d) => d === name);
  if (!known) return undefined;
  const rest: string[] = [];
  let film: string | undefined;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] as string;
    if (arg.startsWith("--film=")) film = arg.slice("--film=".length);
    else if (TAKES.has(arg)) {
      i++;
      if (arg === "--film") film = args[i];
    } else if (!arg.startsWith("--")) rest.push(arg);
  }
  const help = args.some((arg) => arg === "--help" || arg === "-h");
  return {
    ...{ name: known, rest },
    ...(film === undefined ? {} : { film }),
    ...(help ? { help } : {}),
  };
}

/** What a helper may not run: the Director's commands but `next` and `wait`, and the approvals. */
export const NOT_A_HELPERS =
  /(?:^|[\s;&|(`"'/])(?:framevise|fv)["']?\s+(?:--?\S+\s+)*(new|show|yes|change|answer|suggest|hook|gate)\b/;
