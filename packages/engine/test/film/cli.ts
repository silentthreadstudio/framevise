/**
 * Runs `framevise import` as the user would: the CLI binary as a child process on this runtime,
 * against a fresh engine home that it autostarts, stopped again afterwards. The CLI is reached by
 * its path, never imported.
 */
import { execFile } from "node:child_process";
import { join } from "node:path";
import { stopAtEnd, stopEngine } from "../api/helpers.ts";

const CLI = join(import.meta.dirname, "..", "..", "..", "cli", "src", "main.ts");

export interface CliRun {
  code: number;
  json: unknown;
  stderr: string;
}

/** `framevise import <lab> --film <out> --json` with `FRAMEVISE_HOME=home`; stops its engine. */
export async function cliImport(lab: string, out: string, home: string): Promise<CliRun> {
  const env: NodeJS.ProcessEnv = { ...process.env, FRAMEVISE_HOME: home };
  delete env.FRAMEVISE_ENGINE;
  stopAtEnd(home);
  try {
    return await new Promise((resolve) => {
      execFile(
        process.execPath,
        [CLI, "import", lab, "--film", out, "--json"],
        { env, maxBuffer: 1 << 24 },
        (error, stdout, stderr) => {
          const code = error ? Number((error as { code?: unknown }).code ?? 1) : 0;
          let json: unknown;
          try {
            json = JSON.parse(stdout);
          } catch {
            json = stdout;
          }
          resolve({ code, json, stderr });
        },
      );
    });
  } finally {
    await stopEngine(home);
  }
}
