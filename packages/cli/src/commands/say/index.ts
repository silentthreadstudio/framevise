/** `framevise say "<text>" <out.wav>`: the free English voice of this computer speaks a text. */
import { KokoroVoice } from "@framevise/spec";
import { quoted } from "../../control/index.ts";
import type { Command } from "../../main.ts";
import { make } from "../../making/index.ts";
import { UsageError } from "../../output/index.ts";

const USAGE = '"<text>" <out.wav> [--voice <name>] [--film <dir>] [--json]';

const say: Command = {
  usage: USAGE,
  options: { voice: { type: "string" } },
  run: async ({ positionals, values }) => {
    const [text, out, ...more] = positionals;
    if (text === undefined || out === undefined || more.length > 0) {
      throw new UsageError(`framevise say ${USAGE}`);
    }
    const voice = KokoroVoice.optional().safeParse(values.voice);
    if (!voice.success) {
      throw new UsageError(
        `${quoted(String(values.voice))} is no voice of this command: write one such as af_heart, am_michael or bm_george`,
      );
    }
    const name = voice.data;
    return make(out, values, (engine, place) =>
      engine.makeSay({ ...place, text, out, ...(name === undefined ? {} : { voice: name }) }),
    );
  },
};

export default say;
