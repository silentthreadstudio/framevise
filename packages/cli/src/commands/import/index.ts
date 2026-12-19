/**
 * `framevise import <path> [--film <dir>]`: the engine imports the lab folder at `<path>` into a
 * new film folder (`--film`, by default `./<name of the lab folder>`), registers it and journals
 * the lab's approvals. The answer lists the gates and the warnings to read, such as animation
 * that selects by visible text. The lab is only read.
 */
import { request } from "node:http";
import { basename, resolve } from "node:path";
import { EngineError, type EnginePaths } from "@framevise/engine/client";
import { ApiError, type ImportRequest, ImportResponse } from "@framevise/spec";
import { linkEngine } from "../../engine-link/index.ts";
import type { Command } from "../../main.ts";
import { UsageError } from "../../output/index.ts";

/** The request's events; with two @types/node versions installed, ClientRequest loses them. */
interface RequestEvents {
  once(event: "error", listener: (error: Error) => void): void;
}

/** POSTs the import to the engine's socket; the engine client has no import call of its own. */
function post(paths: EnginePaths, body: ImportRequest): Promise<ImportResponse> {
  const payload = JSON.stringify(body);
  return new Promise((ok, fail) => {
    const req = request(
      {
        socketPath: paths.socket,
        method: "POST",
        path: "/v0/import",
        headers: { "content-type": "application/json" },
      },
      (res) => {
        let text = "";
        res.setEncoding("utf8");
        res.on("data", (chunk: string) => {
          text += chunk;
        });
        res.on("end", () => {
          try {
            const status = res.statusCode ?? 0;
            const reply: unknown = JSON.parse(text);
            if (status >= 200 && status < 300) return ok(ImportResponse.parse(reply));
            const refusal = ApiError.safeParse(reply);
            fail(
              refusal.success
                ? new EngineError(status, refusal.data)
                : new Error(`the engine failed the import (${status}): ${text}`),
            );
          } catch (e) {
            fail(e);
          }
        });
      },
    );
    (req as unknown as RequestEvents).once("error", fail);
    req.end(payload);
  });
}

const importCommand: Command = {
  usage: "<path> [--film <dir>] [--json]",
  run: async ({ positionals, values }) => {
    const [path, ...extra] = positionals;
    if (path === undefined || extra.length > 0) {
      throw new UsageError("framevise import <path> [--film <dir>] [--json]");
    }
    const film = values.film as string | undefined;
    if (film === "") throw new UsageError("--film needs a folder: pass --film <dir>");
    const from = resolve(path);
    const to = resolve(film ?? basename(from));
    const engine = await linkEngine();
    return { body: await post(engine.paths, { from, to }) };
  },
};

export default importCommand;
