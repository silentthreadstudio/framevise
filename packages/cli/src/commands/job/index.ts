/**
 * `framevise job`: `run voice` gives the film a spoken take and its words with the free local
 * voice, `list` shows the film's jobs and `cancel` stops one. `run voice` answers within 45 s:
 * `pending` (exit 0) means run the same command again; `done` exits 0; `failed` and a refusal exit
 * 4 with the reason, and a step that takes no voice exits 3.
 */
import { KokoroVoice, NewAssetId, VOICE_SPEED, VoiceProvider } from "@framevise/spec";
import { quoted } from "../../control/index.ts";
import { findFilm, linkEngine } from "../../engine-link/index.ts";
import type { Command } from "../../main.ts";
import { EXIT, UsageError } from "../../output/index.ts";

const RUN = "[--with kokoro|elevenlabs] [--voice <name>] [--speed <n>] [--id <take>]";
const COMMON = "[--film <dir>] [--json]";

const VOICE_USAGE = `${RUN} ${COMMON}`;

const voice: Command = {
  usage: VOICE_USAGE,
  options: {
    with: { type: "string" },
    voice: { type: "string" },
    speed: { type: "string" },
    id: { type: "string" },
  },
  run: async ({ positionals, values }) => {
    if (positionals.length > 0) throw new UsageError(`framevise job run voice ${VOICE_USAGE}`);
    const provider = VoiceProvider.exclude(["none"]).optional().safeParse(values.with);
    if (!provider.success) throw new UsageError("--with is kokoro or elevenlabs");
    const name = KokoroVoice.optional().safeParse(values.voice);
    if (!name.success) {
      throw new UsageError(
        `${quoted(String(values.voice))} is not a Kokoro English voice, such as af_heart`,
      );
    }
    const { min, max } = VOICE_SPEED;
    const speed = values.speed === undefined ? undefined : Number(values.speed);
    if (speed !== undefined && !(speed >= min && speed <= max)) {
      throw new UsageError(`--speed is a number from ${min} to ${max}`);
    }
    const id = NewAssetId.optional().safeParse(values.id);
    if (!id.success) throw new UsageError("--id is lowercase words joined by -");
    const film = findFilm(values.film as string | undefined);
    const engine = await linkEngine();
    const body = await engine.voice({
      film,
      ...(provider.data === undefined ? {} : { with: provider.data }),
      ...(name.data === undefined ? {} : { voice: name.data }),
      ...(speed === undefined ? {} : { speed }),
      ...(id.data === undefined ? {} : { id: id.data }),
    });
    return { body, exit: body.status === "failed" ? EXIT.misses : EXIT.ok };
  },
};
const list: Command = {
  usage: COMMON,
  run: async ({ positionals, values }) => {
    if (positionals.length > 0) throw new UsageError(`framevise job list ${COMMON}`);
    const film = findFilm(values.film as string | undefined);
    const engine = await linkEngine();
    const { film: slug, jobs } = await engine.status({ film });
    const rows = jobs.map(({ id, kind, status, reason, progress, credits }) => ({
      id,
      kind,
      status,
      ...(reason ? { reason } : {}),
      ...(progress === undefined ? {} : { progress }),
      credits: credits ?? 0,
    }));
    return { body: { film: slug, jobs: rows } };
  },
};

const cancel: Command = {
  usage: `<id> ${COMMON}`,
  run: async ({ positionals, values }) => {
    const [id, ...more] = positionals;
    if (id === undefined || more.length > 0) {
      throw new UsageError(`framevise job cancel <id> ${COMMON}`);
    }
    const film = findFilm(values.film as string | undefined);
    const engine = await linkEngine();
    return { body: await engine.jobCancel({ film, id }) };
  },
};

const job: Command = { subcommands: { run: { subcommands: { voice } }, list, cancel } };

export default job;
