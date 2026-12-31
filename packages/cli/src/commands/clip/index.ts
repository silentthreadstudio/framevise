/** `framevise clip <page> <out.mp4>`: seconds of a page as a video, a test or the whole film. */
import type { Command } from "../../main.ts";
import { make, secondIn } from "../../making/index.ts";
import { UsageError } from "../../output/index.ts";

const USAGE =
  "<page> <out.mp4> --from <second> --to <second> [--sound <a.wav>] [--draft | --anew] [--film <dir>] [--json]";

const clip: Command = {
  usage: USAGE,
  options: {
    from: { type: "string" },
    to: { type: "string" },
    sound: { type: "string" },
    draft: { type: "boolean" },
    anew: { type: "boolean" },
  },
  run: async ({ positionals, values }) => {
    const [page, out, ...more] = positionals;
    if (page === undefined || out === undefined || more.length > 0 || values.to === undefined) {
      throw new UsageError(`framevise clip ${USAGE}`);
    }
    const from = secondIn(String(values.from ?? "0"));
    const to = secondIn(String(values.to));
    const sound = values.sound as string | undefined;
    return make(page, values, (engine, place) =>
      engine.makeClip({
        ...{ ...place, page, out, from, to },
        ...(sound === undefined ? {} : { sound }),
        ...(values.draft === true ? { draft: true } : {}),
        ...(values.anew === true ? { anew: true } : {}),
      }),
    );
  },
};

export default clip;
