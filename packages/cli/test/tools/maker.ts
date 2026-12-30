/** A maker's server on this computer, as the engine's own tests have one (`engine/test/tools`). */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ToolFile } from "@framevise/spec";

export interface Maker {
  /** An archive with one file, `inside/<path>`, that can be run. */
  file(name: string, path: string, text: string, more?: Partial<ToolFile>): ToolFile;
  /** Answers for the file `name` in another way than with it. */
  instead(name: string, answer: (response: ServerResponse) => void): void;
  /** What was asked for, by its name. */
  asked: string[];
  close(): void;
}

export async function maker(): Promise<Maker> {
  const dir = mkdtempSync(join(tmpdir(), "fv-maker-"));
  const answers = new Map<string, (response: ServerResponse) => void>();
  const asked: string[] = [];
  const server = createServer((request, response) => {
    const name = decodeURIComponent((request.url ?? "").slice(1));
    asked.push(name);
    answers.get(name)?.(response);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    asked,
    file: (name, path, text, more = {}) => {
      const from = mkdtempSync(join(dir, "files-"));
      mkdirSync(join(from, "inside"));
      writeFileSync(join(from, "inside", path), text);
      chmodSync(join(from, "inside", path), 0o755);
      execFileSync("tar", ["-czf", `${from}.tgz`, "-C", from, "inside"]);
      const body = readFileSync(`${from}.tgz`);
      answers.set(name, (response) => response.end(body));
      const sum = `sha256-${createHash("sha256").update(body).digest("hex")}`;
      const url = `http://127.0.0.1:${port}/${encodeURIComponent(name)}`;
      return { name, url, sum, bytes: body.length, strip: 1, ...more };
    },
    instead: (name, answer) => void answers.set(name, answer),
    close: () => {
      server.closeAllConnections();
      server.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
