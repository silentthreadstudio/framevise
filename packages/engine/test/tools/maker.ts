/** A maker's server on this computer, for tests: archives made for the test, with their sums. */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { ToolFile } from "@framevise/spec";

/** A program that says `line` whatever it is asked. */
export const says = (line: string) => `#!/bin/sh\necho "${line}"\n`;

export interface Maker {
  /** An archive of these files, by their paths; those that begin with `#!` can be run. */
  file(name: string, files: Record<string, string>, more?: Partial<ToolFile>): ToolFile;
  /** Answers for that file in another way than with the whole of it. */
  instead(
    file: Pick<ToolFile, "name">,
    answer: (response: ServerResponse, body: Buffer) => void,
  ): void;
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
    const answer = answers.get(name);
    if (answer) answer(response);
    else response.writeHead(404).end();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  const bodies = new Map<string, Buffer>();
  return {
    asked,
    file: (name, files, more = {}) => {
      const from = mkdtempSync(join(dir, "files-"));
      for (const [path, text] of Object.entries(files)) {
        mkdirSync(dirname(join(from, path)), { recursive: true });
        writeFileSync(join(from, path), text);
        if (text.startsWith("#!")) chmodSync(join(from, path), 0o755);
      }
      const archive = `${from}.tgz`;
      execFileSync("tar", ["-czf", archive, "-C", from, ...readdirSync(from)]);
      const body = readFileSync(archive);
      bodies.set(name, body);
      answers.set(name, (response) => response.end(body));
      const sum = `sha256-${createHash("sha256").update(body).digest("hex")}`;
      const url = `http://127.0.0.1:${port}/${encodeURIComponent(name)}`;
      return { name, url, sum, bytes: body.length, ...more };
    },
    instead: ({ name }, answer) =>
      void answers.set(name, (response) => answer(response, bodies.get(name) ?? Buffer.alloc(0))),
    close: () => {
      server.closeAllConnections();
      server.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
