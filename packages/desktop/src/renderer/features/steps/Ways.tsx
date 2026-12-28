/** Up to three ways to tell a raw idea, all in view: the one he picks is large, and a press picks. */
import type { SheetAnswer } from "@framevise/spec";
import { type CSSProperties, useRef } from "react";
import type { Source } from "../../shared/review/Files.tsx";
import { pickId, useNumberKeys } from "../../shared/review/number-keys.ts";
import { Icon } from "../../shared/ui/index.ts";
import { type Files, fileOf } from "./files.ts";
import { Sight, TALL } from "./Stage.tsx";

export function Ways(props: {
  answers: readonly SheetAnswer[];
  /** The one that is large. */
  large: string | undefined;
  picked: string | undefined;
  files: Files;
  source: Source;
  ratio: number;
  onPick?: ((id: string) => void) | undefined;
}) {
  const { answers, large, picked, files, source, onPick } = props;
  const list = useRef<HTMLUListElement>(null);
  useNumberKeys(
    list,
    answers.map(({ id }) => id),
    onPick,
  );
  const { w, h } = files.media.find((one) => one.path === answers[0]?.file && one.w) ?? {};
  const ratio = w && h ? w / h : props.ratio;
  return (
    <section className="sight" aria-label="The ways">
      <ul
        ref={list}
        className="ways"
        data-tall={ratio < TALL ? "" : undefined}
        style={{ "--ratio": ratio, "--n": answers.length - 1 } as CSSProperties}
      >
        {answers.map(({ id, title, line, file, suggested }, i) => {
          const there = file !== undefined && files.media.some(({ path }) => path === file);
          const mine = picked === id;
          return (
            <li key={id} className="way" data-large={large === id ? "" : undefined}>
              <button
                type="button"
                className="bare"
                id={pickId(id)}
                aria-pressed={mine}
                aria-keyshortcuts={String(i + 1)}
                aria-describedby={`line-${id}`}
                disabled={!onPick}
                onClick={() => onPick?.(id)}
              >
                <span className="way-name" dir="auto">
                  {title}
                  {mine && <Icon name="done" />}
                  {suggested && <em>Suggested</em>}
                </span>
                {there ? (
                  <Sight
                    file={fileOf(files, file)}
                    url={source.client.mediaUrl(source.film, file, source.revision)}
                    onDone={(shown) =>
                      source.report(file, shown ? "ready" : "failed", source.revision)
                    }
                  />
                ) : (
                  <span className="way-empty">The sketch comes here</span>
                )}
              </button>
              <span id={`line-${id}`} className="sr-only">
                {line}
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
