/** His mix: movement, letters and colours, each from one look. It stands with the words. */
import { LOOK_PARTS, type LookMix, type LookPart, type SheetAnswer } from "@framevise/spec";
import type { CSSProperties } from "react";
import type { Source } from "../../../shared/review/Files.tsx";
import { Picture } from "../../../shared/ui/Picture.tsx";
import { letterOf, mixSays } from "../mix.ts";
import type { Item } from "../use-clips.tsx";
import { Still } from "./frames.tsx";

const PARTS: Record<LookPart, [name: string, says: string]> = {
  movement: ["Movement", "How things move"],
  letters: ["Letters", "The words"],
  colours: ["Colours", "The paint"],
};

export function Mix(props: {
  answers: readonly SheetAnswer[];
  items: readonly Item[];
  source: Source;
  pick: string | undefined;
  mix: LookMix | undefined;
  /** Absent once the step is answered. */
  onMix: ((mix: LookMix) => void) | undefined;
}) {
  const { answers, items, source, pick, mix, onMix } = props;
  const says = mixSays(answers, pick, mix);
  const columns = answers.map((answer, at) => ({
    answer,
    letter: letterOf(at),
    item: items.find(({ key }) => key === answer.id),
  }));
  return (
    <section className="mix" aria-labelledby="mix">
      <h2 id="mix">Your mix</h2>
      <div className="mix-grid" style={{ "--n": answers.length } as CSSProperties}>
        <span />
        {columns.map(({ answer, letter }) => (
          <span key={answer.id} className="mix-head" aria-hidden="true">
            <span className="style-letter">{letter}</span>
            {/* Three names have no room here; the strip below says them beside their letters. */}
            {columns.length < 3 && <span dir="auto">{answer.title}</span>}
          </span>
        ))}
        {LOOK_PARTS.map((part) => {
          const [name, hint] = PARTS[part];
          return (
            <fieldset key={part} className="mix-row">
              <legend className="sr-only">{name}</legend>
              <span className="mix-name" aria-hidden="true">
                <strong>{name}</strong>
                <small>{hint}</small>
              </span>
              {columns.map(({ answer, item }) => (
                <button
                  key={answer.id}
                  type="button"
                  className="bare mix-one"
                  data-mix={part}
                  data-of={answer.id}
                  aria-label={`${name} from ${answer.title}`}
                  aria-pressed={(mix?.[part] ?? pick) === answer.id}
                  disabled={!onMix}
                  onClick={() => {
                    const { [part]: _, ...rest } = mix ?? {};
                    // Of his own one it needs no word.
                    onMix?.(answer.id === pick ? rest : { ...rest, [part]: answer.id });
                  }}
                >
                  <Sample {...{ part, answer, item, source }} />
                </button>
              ))}
            </fieldset>
          );
        })}
      </div>
      <p className="mix-says" role="status">
        <strong dir="auto">
          {says ?? `All of it from ${answers.find(({ id }) => id === pick)?.title}`}
        </strong>
        <span>You see the mix in the next step.</span>
      </p>
    </section>
  );
}

/** What a part of a version looks like, small: its colours, its letters, or a picture of it. */
function Sample(props: {
  part: LookPart;
  answer: SheetAnswer;
  item: Item | undefined;
  source: Source;
}) {
  const { part, answer, item, source } = props;
  if (part === "colours" && answer.colours) {
    return (
      <span className="mix-colours">
        {answer.colours.map((colour) => (
          <span key={colour} style={{ background: colour }} />
        ))}
      </span>
    );
  }
  if (part === "letters" && answer.letters) {
    return (
      <Picture
        style={{ background: answer.colours?.[0] }}
        src={source.client.mediaUrl(source.film, answer.letters, source.revision)}
        alt=""
      />
    );
  }
  return item ? <Still {...{ item, source }} second={(item.media?.seconds ?? 0) / 2} /> : null;
}
