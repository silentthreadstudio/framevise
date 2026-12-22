import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { roomProtocolHandler } from "../../../src/main/room-protocol.ts";

const dir = mkdtempSync(join(tmpdir(), "fv-scheme-"));
const root = join(dir, "renderer");
mkdirSync(root);
writeFileSync(join(root, "index.html"), "<p>room</p>");
writeFileSync(join(dir, "secret.txt"), "secret");
symlinkSync(join(dir, "secret.txt"), join(root, "link.txt"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const serve = roomProtocolHandler(root);
const get = (path: string) => serve(new Request(`framevise-room://app/${path}`));

describe("the room's scheme", () => {
  test("serves the built page", async () => {
    const page = get("index.html");
    expect(page.headers.get("content-type")).toStartWith("text/html");
    expect(await page.text()).toBe("<p>room</p>");
  });

  test("reads nothing outside the renderer folder", () => {
    for (const path of [
      "",
      "../secret.txt",
      "%2e%2e/secret.txt",
      "..%2fsecret.txt",
      "%2e%2e%2fsecret.txt",
      "..%5csecret.txt",
      "link.txt",
      "index.html%00",
    ]) {
      expect(get(path).status).toBe(404);
    }
  });

  test("answers no other host and no other method", () => {
    expect(serve(new Request("framevise-room://other/index.html")).status).toBe(404);
    const post = new Request("framevise-room://app/index.html", { method: "POST" });
    expect(serve(post).status).toBe(404);
  });
});
