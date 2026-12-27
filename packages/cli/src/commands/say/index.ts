/**
 * `framevise say "<text>" <out.wav>`: the free English voice of this computer speaks a text. `--as
 * '<word>=<how it sounds>'` gives the sound of a word it cannot say, once for each such word.
 */
import { KokoroVoice } from "@framevise/spec";
import { quoted } from "../../control/index.ts";
import type { Command } from "../../main.ts";
import { make } from "../../making/index.ts";
import { UsageError } from "../../output/index.ts";

const USAGE =
  "\"<text>\" <out.wav> [--voice <name>] [--as '<word>=<how it sounds>']… [--film <dir>] [--json]";

/** A word and its sound. No sound holds a "=", and a word may. */
function sound(raw: string): [string, string] {
  const at = raw.lastIndexOf("=");
  const word = raw.slice(0, Math.max(at, 0)).trim();
  const form = raw.slice(at + 1).trim();
  if (word === "" || form === "") {
    throw new UsageError(
      `--as ${quoted(raw)} names no word with its sound: write both, such as --as 'nginx=engine X'`,
    );
  }
  return [word.replace(/\s+/g, " "), form];
}

const say: Command = {
  usage: USAGE,
  options: { voice: { type: "string" }, as: { type: "string", multiple: true } },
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
    const sounds = (values.as as string[] | undefined)?.map(sound);
    return make(out, values, (engine, place) =>
      engine.makeSay({
        ...{ ...place, text, out },
        ...(name === undefined ? {} : { voice: name }),
        ...(sounds === undefined ? {} : { spoken: Object.fromEntries(sounds) }),
      }),
    );
  },
};

export default say;
