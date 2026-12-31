/** The first steps, main's part, in homes of their own: the link, the folder and what he is told. */
import { afterAll, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { lineFor } from "../../src/main/setup/command.ts";
import { suggested } from "../../src/main/setup/folder.ts";
import { createSetup, readAsk, type SetupOptions } from "../../src/main/setup/index.ts";
import { typed } from "../../src/main/setup/paths.ts";

const root = realpathSync(mkdtempSync(join(tmpdir(), "fv-setup-")));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const script = (path: string, body: string) => {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  return path;
};
/** Sets a folder up as `install` does; `$3` is the host and `$8` the folder. */
const INSTALL = `mkdir -p "$8/.fv" && echo '{"hosts":{"'"$3"'":{}}}' > "$8/.fv/install.json"`;
/** Knows the three ways too, and keeps the one for all projects in a file of its own. */
const THREE = `
case "$*" in *--opens) printf %s "$3" > "$HOME/opens";; esac
if [ "$2" = --ways ]; then
  [ -f "$HOME/opens" ] && opens=',"opens":"'$(cat "$HOME/opens")'"'
  [ -f "$HOME/everywhere" ] && user='"claude"'
  [ -f "$HOME/Framevise/.fv/install.json" ] && own='"claude"'
  echo '{"ways":[{"scope":"folder","dir":"'"$HOME"'/Framevise","hosts":['"$own"']},
    {"scope":"project","dir":"/","hosts":[],"set_up":[]},
    {"scope":"user","hosts":['"$user"'],"says":{"claude":"Every chat lists it","opencode":"Same"},
     "dirs":{"claude":"'"$HOME"'/.claude","opencode":"'"$HOME"'/.config/opencode"}}]'"$opens"'}'
elif [ "$5" = user ]; then
  [ "$7" != --film ] && touch "$HOME/everywhere" && echo '{"ok":true}'
else
  ${INSTALL}
fi`;

let count = 0;
const mac = (more: Partial<SetupOptions> & { install?: string; path?: string } = {}) => {
  const home = join(root, `home-${++count}`);
  mkdirSync(home);
  const program = script(join(root, `app-${count}.app`, IN_APP), more.install ?? INSTALL);
  const path = more.path ?? "/usr/bin:/bin";
  const shown: string[] = [];
  const setup = createSetup({
    ...{ program, runs: [program], home, env: { SHELL: "/bin/zsh", HOME: home } },
    ...{ kept: join(home, "data/films-folder.json"), show: (folder) => void shown.push(folder) },
    choose: async () => undefined,
    loginPath: async () => path.replaceAll("~", home),
    ...more,
  });
  return { home, program, setup, shown, link: join(home, ".local/bin/framevise") };
};
const IN_APP = "Contents/Resources/framevise/bin/framevise";

describe("the command", () => {
  test("is linked, and he is given the line where his terminal does not find it", async () => {
    const { setup, link, program } = mac();
    expect((await setup({ act: "look" })).command?.state).toBe("missing");
    expect(existsSync(link)).toBe(false);
    const { command, failed } = await setup({ act: "link" });
    expect(failed).toBeUndefined();
    expect(readlinkSync(link)).toBe(program);
    expect(command).toEqual({
      ...{ state: "line", at: "~/.local/bin/framevise" },
      line: `echo 'export PATH="$HOME/.local/bin:$PATH"' >> ~/.zshrc && source ~/.zshrc`,
    });
  });

  test("is ready where the folder is on his PATH, or another framevise is", async () => {
    const { setup } = mac({ path: "~/.local/bin:/usr/bin" });
    expect((await setup({ act: "link" })).command?.state).toBe("ready");
    const other = script(join(root, "checkout/framevise"), "true");
    const { setup: second } = mac({ path: join(other, "..") });
    expect((await second({ act: "look" })).command).toEqual({ state: "ready", at: other });
  });

  test("takes the place of a dead link and of another copy of the app, never of his own", async () => {
    const { setup, link, program, home } = mac();
    mkdirSync(join(home, ".local/bin"), { recursive: true });
    symlinkSync(join(home, "gone"), link);
    await setup({ act: "link" });
    expect(readlinkSync(link)).toBe(program);

    const old = script(join(home, "Old.app", IN_APP), "true");
    rmSync(link);
    symlinkSync(old, link);
    expect((await setup({ act: "look" })).command?.state).toBe("missing");
    await setup({ act: "link" });
    expect(readlinkSync(link)).toBe(program);

    rmSync(link);
    script(link, "echo mine");
    const { command, failed } = await setup({ act: "link" });
    expect(command?.state).toBe("taken");
    expect(failed?.why).toContain("Something else lies at ~/.local/bin/framevise");
    expect(readFileSync(link, "utf8")).toContain("echo mine");
  });

  test("a checkout has none", async () => {
    const { setup } = mac({ program: undefined });
    expect((await setup({ act: "link" })).command).toBeUndefined();
  });

  test("the line is for the shell he has", () => {
    expect(lineFor("/bin/bash")).toEndWith(">> ~/.bash_profile && source ~/.bash_profile");
    expect(lineFor("/opt/homebrew/bin/fish")).toBe("fish_add_path ~/.local/bin");
    expect(lineFor(undefined)).toEndWith("source ~/.profile");
  });
});

describe("the folder", () => {
  test("is set up for the chat he has, and known when he comes back", async () => {
    const { setup, home, shown } = mac();
    script(join(home, ".local/bin/claude"), "true");
    const before = await setup({ act: "look" });
    expect(before.hosts).toEqual(["claude"]);
    expect(before.folder).toEqual({ at: "~/Framevise", for: [] });
    expect(existsSync(join(home, "Framevise"))).toBe(false);
    const after = await setup({ act: "prepare", way: "folder", host: "claude" });
    expect(after.folder).toEqual({ at: "~/Framevise", for: ["claude"] });
    expect(after.opens).toBe("cd ~/Framevise && framevise");
    await setup({ act: "show", way: "folder" });
    expect(shown).toEqual([join(home, "Framevise")]);
  });

  test("another one is taken, his whole home is not", async () => {
    let pick = "";
    const { setup, home } = mac({ choose: async () => pick });
    pick = home;
    expect((await setup({ act: "choose", way: "folder" })).failed?.act).toBe("choose");
    pick = root;
    expect((await setup({ act: "choose", way: "folder" })).failed?.act).toBe("choose");
    pick = join(home, "My films");
    const chosen = await setup({ act: "choose", way: "folder" });
    expect(chosen.failed).toBeUndefined();
    expect(chosen.folder.at).toBe("~/My films");
    expect(chosen.opens).toBe("cd ~/'My films' && framevise");
  });

  test("says what the command said when it did not work, and is not kept", async () => {
    const said = `echo '{"error":"refused","message":"No room in '"$8"'"}'; exit 3`;
    const { setup, home } = mac({ install: said });
    const { failed, folder } = await setup({ act: "prepare", way: "folder", host: "claude" });
    expect(failed).toEqual({ act: "prepare", why: "No room in ~/Framevise." });
    expect(folder.for).toEqual([]);
    expect(existsSync(join(home, "data/films-folder.json"))).toBe(false);
    // A look later still says it, until he does something.
    expect((await setup({ act: "look" })).failed?.act).toBe("prepare");
  });

  test("one that holds something else is not offered", () => {
    const { home } = mac();
    mkdirSync(join(home, "Framevise"));
    writeFileSync(join(home, "Framevise/.DS_Store"), "");
    expect(suggested(home)).toBe(join(home, "Framevise"));
    writeFileSync(join(home, "Framevise/taxes.txt"), "");
    expect(suggested(home)).toBe(join(home, "Framevise-films"));
  });
});

describe("the three ways", () => {
  const three = (more: Parameters<typeof mac>[0] = {}) => mac({ install: THREE, ...more });

  test("its own folder is opened by the word alone, where the command knows it", async () => {
    const { setup } = three();
    const before = await setup({ act: "look" });
    expect([before.way, before.folder.for, before.user?.for]).toEqual(["folder", [], []]);
    const after = await setup({ act: "prepare", way: "folder", host: "claude" });
    expect([after.way, after.folder.for, after.opens]).toEqual(["folder", ["claude"], "framevise"]);
  });

  test("the chat he chose is the one that opens; one that is added leaves it", async () => {
    const { setup } = three();
    const one = await setup({ act: "prepare", way: "folder", host: "claude" });
    expect(one.with).toBe("claude");
    const both = await setup({ act: "prepare", way: "folder", host: "opencode", too: true });
    expect(both.with).toBe("claude");
    const other = await setup({ act: "prepare", way: "folder", host: "opencode" });
    expect(other.with).toBe("opencode");
  });

  test("a project has to be picked, and is known when he comes back", async () => {
    let pick = "";
    const { setup, home } = three({ choose: async () => pick });
    const none = await setup({ act: "prepare", way: "project", host: "claude" });
    expect(none.failed).toEqual({ act: "prepare", why: "Choose a project first." });
    pick = home;
    const wrong = await setup({ act: "choose", way: "project" });
    expect(wrong.failed?.why).toStartWith("Choose the folder of one project");
    pick = join(home, "code/site");
    const picked = await setup({ act: "choose", way: "project" });
    expect(picked.project).toEqual({ at: "~/code/site", for: [] });
    const after = await setup({ act: "prepare", way: "project", host: "claude" });
    expect(after.way).toBe("project");
    expect(after.project?.for).toEqual(["claude"]);
    expect(after.opens).toBe("cd ~/code/site && framevise");
    expect(after.folder.for).toEqual([]);
    const kept = JSON.parse(readFileSync(join(home, "data/films-folder.json"), "utf8"));
    expect(kept).toEqual({ way: "project", project: join(home, "code/site") });
  });

  test("everywhere says what it brings, and names no folder to the command", async () => {
    const { setup, home } = three();
    expect((await setup({ act: "look" })).user).toEqual({
      ...{ at: { claude: "~/.claude", opencode: "~/.config/opencode" }, for: [] },
      says: { claude: "Every chat lists it", opencode: "Same" },
    });
    expect(existsSync(join(home, "everywhere"))).toBe(false);
    const after = await setup({ act: "prepare", way: "user", host: "claude" });
    expect([after.failed, after.way, after.user?.for]).toEqual([undefined, "user", ["claude"]]);
    expect(after.opens).toBe("framevise");
    expect(existsSync(join(home, "Framevise"))).toBe(false);
  });

  test("everywhere is not believed to be done where the command says nothing", async () => {
    const { setup } = mac({ install: "true" });
    const { failed } = await setup({ act: "prepare", way: "user", host: "claude" });
    expect(failed?.why).toStartWith("It could not be set up for all your projects.");
  });

  test("a command that does not tell them leaves only the folder", async () => {
    expect((await mac().setup({ act: "look" })).user).toBeUndefined();
  });
});

test("a path is typed so that a shell reads it as one word", () => {
  expect(typed("/Users/a/it's here", "/Users/a")).toBe("~/'it'\\''s here'");
  expect(typed("/Volumes/$(x)", "/Users/a")).toBe("'/Volumes/$(x)'");
});

test("the page can ask only for what there is, and names no path", () => {
  expect(readAsk({ act: "prepare", way: "user", host: "claude", folder: "/etc" })).toEqual({
    ...{ act: "prepare", way: "user", host: "claude" },
  });
  expect(readAsk({ act: "prepare", way: "folder", host: "rm" })).toEqual({ act: "look" });
  expect(readAsk({ act: "prepare", way: "/etc", host: "claude" })).toEqual({ act: "look" });
  expect(readAsk({ act: "choose", way: "user" })).toEqual({ act: "look" });
  expect(readAsk(undefined)).toEqual({ act: "look" });
});
