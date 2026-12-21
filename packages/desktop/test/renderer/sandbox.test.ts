import { afterAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { readRoom, roomHandler } from "../../src/main/room/handover.ts";
import { confineWindow, sandboxedPreferences } from "../../src/main/room/window.ts";

const DESKTOP = resolve(import.meta.dirname, "../..");
const dir = mkdtempSync(join(tmpdir(), "fv-renderer-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("the renderer's sandbox", () => {
  test("the window is isolated, sandboxed and without Node", () => {
    expect(sandboxedPreferences("/p.cjs")).toEqual({
      preload: "/p.cjs",
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    });
    const main = readFileSync(join(DESKTOP, "src/main/index.ts"), "utf8");
    expect(main).toContain("webPreferences: sandboxedPreferences(");
    expect(main).toContain("confineWindow(win.webContents)");
    expect(main).toContain("ipcMain.handle(ROOM_CHANNEL, roomHandler(win.webContents, ");
  });

  test("the window cannot navigate away or open another", () => {
    let prevented = false;
    let opened: unknown;
    confineWindow({
      on: ((_name: string, listener: (event: { preventDefault(): void }) => void) => {
        listener({
          preventDefault: () => {
            prevented = true;
          },
        });
      }) as never,
      setWindowOpenHandler: (handler) => {
        opened = handler({} as never);
      },
    });
    expect(prevented).toBe(true);
    expect(opened).toEqual({ action: "deny" });
  });

  test("the built page needs no Node and allows only its own scripts", () => {
    const out = join(dir, "renderer");
    const built = spawnSync(
      process.execPath,
      ["build", "src/renderer/app/index.html", "--production", `--outdir=${out}`],
      { cwd: DESKTOP, encoding: "utf8" },
    );
    expect(built.status).toBe(0);
    const files = readdirSync(out);
    const script = files.find((f) => f.endsWith(".js"));
    const code = readFileSync(join(out, script ?? ""), "utf8");
    expect(code).not.toMatch(/\brequire\(|["']node:|\bprocess\.env\b/);
    const html = readFileSync(join(out, "index.html"), "utf8");
    const policies = [
      ...html.matchAll(/http-equiv="Content-Security-Policy"\s+content="([^"]*)"/g),
    ];
    expect(policies.map((m) => m[1])).toEqual([
      "default-src 'none'; script-src 'self'; style-src 'self'",
    ]);
    expect(html).toContain(`src="./${script}"`);
  });
});

describe("the room handover", () => {
  const paths = { lock: join(dir, "engine.lock"), token: join(dir, "page.token") };
  const write = (lock: unknown, token = "tok") => {
    writeFileSync(paths.lock, JSON.stringify(lock));
    writeFileSync(paths.token, token);
  };

  test("gives the running engine's origin and token", () => {
    write({ pid: process.pid, page: 4100 }, "tok\n");
    expect(readRoom(paths)).toEqual({ origin: "http://127.0.0.1:4100", token: "tok" });
  });

  test("answers the window's main frame and refuses any other", () => {
    write({ pid: process.pid, page: 4100 });
    const mainFrame = {} as never;
    const handle = roomHandler({ mainFrame }, paths);
    expect(handle({ senderFrame: mainFrame })).toEqual({
      origin: "http://127.0.0.1:4100",
      token: "tok",
    });
    expect(handle({ senderFrame: {} as never })).toBeNull();
    expect(handle({ senderFrame: null })).toBeNull();
  });

  test("is null without a lock, a token, a live engine or a usable lock", () => {
    expect(readRoom({ lock: join(dir, "none"), token: paths.token })).toBeNull();
    write({ pid: process.pid, page: 4100 }, "");
    expect(readRoom(paths)).toBeNull();
    const dead = spawnSync(process.execPath, ["--version"]).pid;
    for (const lock of [
      { pid: dead, page: 4100 },
      { pid: 0, page: 4100 },
      { pid: process.pid },
      { pid: process.pid, page: "80@evil.example" },
      "junk",
    ]) {
      write(lock);
      expect(readRoom(paths)).toBeNull();
    }
  });
});
