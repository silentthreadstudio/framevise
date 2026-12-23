/**
 * `framevise asset add`: the engine copies a file into the film, or makes one of its own effects,
 * and records where it came from. The file is named from the folder the command is run in. A row
 * is never edited afterwards, so every credit is given here.
 */
import { resolve } from "node:path";
import {
  ASSET_MAX_BYTES,
  ASSET_VIDEO_MAX_BYTES,
  AssetCapability,
  CREDIT_MAX,
  NewAssetId,
  ProviderId,
  SynthName,
  TextLine,
} from "@framevise/spec";
import { quoted } from "../../control/index.ts";
import { findFilm, linkEngine } from "../../engine-link/index.ts";
import type { Command } from "../../main.ts";
import { UsageError } from "../../output/index.ts";

const size = (bytes: number) =>
  bytes >= 2 ** 30 ? `${bytes / 2 ** 30} GiB` : `${bytes / 2 ** 20} MiB`;

const FILE =
  "<file> --id <id> --capability <c> [--provider <p>] [--licence <id>] [--licence-url <url>] " +
  "[--source <url>] [--author <name>]";
const USAGE =
  `(${FILE} | --synth ${SynthName.options.join("|")} [--id <id>]) [--film <dir>] [--json]; ` +
  `a video may hold ${size(ASSET_VIDEO_MAX_BYTES)}, any other file ${size(ASSET_MAX_BYTES)}`;

/** The flags that say where a file came from, and the request field of each. */
const CREDITS = {
  licence: "licence",
  "licence-url": "licence_url",
  source: "source",
  author: "author",
} as const;

const add: Command = {
  usage: USAGE,
  options: {
    synth: { type: "string" },
    id: { type: "string" },
    capability: { type: "string" },
    provider: { type: "string" },
    licence: { type: "string" },
    "licence-url": { type: "string" },
    source: { type: "string" },
    author: { type: "string" },
  },
  run: async ({ positionals, values }) => {
    const [file, ...extra] = positionals;
    const synth = values.synth as string | undefined;
    if (extra.length > 0 || (file === undefined) === (synth === undefined) || file === "") {
      throw new UsageError(`framevise asset add ${USAGE}`);
    }
    const flag = <T>(
      name: string,
      schema: { safeParse(v: unknown): { success: true; data: T } | { success: false } },
      what: string,
    ): T | undefined => {
      const value = values[name] as string | undefined;
      if (value === undefined) return undefined;
      const parsed = schema.safeParse(value);
      if (!parsed.success) throw new UsageError(`--${name} ${quoted(value)} is not ${what}`);
      return parsed.data;
    };
    const effect = flag("synth", SynthName, `one of ${SynthName.options.join(", ")}`);
    const id = flag("id", NewAssetId, "an id: lowercase words and numbers joined by -");
    const capability = flag(
      "capability",
      AssetCapability,
      `one of ${AssetCapability.options.join(", ")}`,
    );
    const provider = flag("provider", ProviderId, "a provider id: lowercase words joined by -");
    const credits = Object.fromEntries(
      Object.entries(CREDITS).flatMap(([name, field]) => {
        const value = flag(
          name,
          TextLine.max(CREDIT_MAX),
          `one line of at most ${CREDIT_MAX} characters`,
        );
        return value === undefined ? [] : [[field, value]];
      }),
    );
    if (effect === undefined && (id === undefined || capability === undefined)) {
      throw new UsageError(`add --id and --capability: framevise asset add ${FILE}`);
    }
    const given = Object.keys(values).filter(
      (name) => name === "capability" || name === "provider" || Object.hasOwn(CREDITS, name),
    );
    if (effect !== undefined && given.length > 0) {
      throw new UsageError(`--synth takes --id only, not --${given[0]}`);
    }
    const film = findFilm(values.film as string | undefined);
    const engine = await linkEngine();
    const body = await engine.assetAdd({
      film,
      ...(effect === undefined ? { file: resolve(file as string) } : { synth: effect }),
      ...(id === undefined ? {} : { id }),
      ...(capability === undefined ? {} : { capability }),
      ...(provider === undefined ? {} : { provider }),
      ...credits,
    });
    return { body };
  },
};

const asset: Command = { subcommands: { add } };

export default asset;
