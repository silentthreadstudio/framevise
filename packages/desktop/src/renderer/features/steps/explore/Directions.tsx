/** The two or three films it could be, side by side, each under the finds it grew from. */
import type { FormatId, SheetAnswer } from "@framevise/spec";
import { type CSSProperties, useRef } from "react";
import type { Source } from "../../../shared/review/Files.tsx";
import { pickId, useNumberKeys } from "../../../shared/review/number-keys.ts";
import { Card, Choose, Icon, Tag } from "../../../shared/ui/index.ts";
import { type Files, fileOf } from "../files.ts";
import { Sight } from "../Stage.tsx";
import { Letters, Look } from "./Look.tsx";
import { fontOf, GROUPS, looksOf, type Thing } from "./things.ts";

export function Directions(props: {
  answers: readonly SheetAnswer[];
  things: readonly Thing[];
  files: Files;
  source: Source;
  sample: string;
  format: FormatId | undefined;
  picked: string | undefined;
  onPick?: ((id: string) => void) | undefined;
  onOpen(id: string): void;
}) {
  const { answers, things, files, source, picked, onPick } = props;
  const list = useRef<HTMLUListElement>(null);
  useNumberKeys(
    list,
    answers.map(({ id }) => id),
    onPick,
  );
  const from = (one: SheetAnswer) =>
    (one.from ?? []).flatMap((id) => things.find((thing) => thing.id === id && !thing.gone) ?? []);
  const grown = answers.some((one) => from(one).length > 0);
  const pictures = answers.some(({ file }) => file);
  const [w = 16, h = 9] = (props.format ?? "16x9").split("x").map(Number);
  return (
    <section className="sight ways-room" aria-label="The films it could be">
      <ul
        ref={list}
        className="ways-films"
        data-grown={grown ? "" : undefined}
        style={{ "--n": answers.length, "--shape": w / h } as CSSProperties}
      >
        {answers.map((one, i) => {
          const { id, title, line, file, suggested, weak } = one;
          const there = file !== undefined && files.media.some(({ path }) => path === file);
          const mine = picked === id;
          return (
            <li key={id} data-picked={mine ? "" : undefined}>
              {grown && <Grew {...props} from={from(one)} />}
              <Card
                className="way-film"
                name={title}
                chosen={mine}
                picture={
                  pictures ? (
                    there ? (
                      <Sight
                        file={fileOf(files, file)}
                        url={source.client.mediaUrl(source.film, file, source.revision)}
                      />
                    ) : (
                      <span className="way-none">The sketch comes here</span>
                    )
                  ) : undefined
                }
                line={
                  <>
                    {line}
                    {weak && <span className="way-doubt">Not sure: {weak}</span>}
                  </>
                }
                foot={
                  <Choose
                    id={pickId(id)}
                    name={title}
                    word="Choose this one"
                    keys={String(i + 1)}
                    chosen={mine}
                    onChoose={onPick && (() => onPick(id))}
                  />
                }
              >
                {suggested && <Tag tone="agent">The Director would take this</Tag>}
              </Card>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** What it grew from, and the line from that to the film. */
function Grew(props: {
  from: readonly Thing[];
  source: Source;
  sample: string;
  onOpen(id: string): void;
}) {
  const { from, source, sample, onOpen } = props;
  if (from.length === 0) return <div className="grew" />;
  return (
    <div className="grew" data-n={from.length}>
      <p className="grew-head">It grew from</p>
      <ul>
        {from.map((thing) => {
          const [look] = looksOf(thing);
          const font = fontOf(thing);
          return (
            <li key={thing.id}>
              <button
                type="button"
                className="bare"
                data-like={thing.mark === "like" ? "" : undefined}
                onClick={() => onOpen(thing.id)}
              >
                <span className="grew-picture" aria-hidden="true">
                  {look ? (
                    <Look file={look} version={thing.version} source={source} w={160} />
                  ) : font ? (
                    <Letters {...{ thing, source, sample }} file={font} />
                  ) : (
                    <Icon name={GROUPS.find(([id]) => id === thing.kind)?.[2] ?? "star"} />
                  )}
                </span>
                <b dir="auto">{thing.title}</b>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
