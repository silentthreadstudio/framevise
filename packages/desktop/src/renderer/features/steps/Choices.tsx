/**
 * The answers side by side: what was made for each, large, then its name, which is the button that
 * picks it, and its line. Keys 1 to 3 pick too.
 */
import type { SheetAnswer, ShownMedia, StepId } from "@framevise/spec";
import { type CSSProperties, useRef } from "react";
import { FileMedia, type Source } from "../../shared/review/Files.tsx";
import { pickId, useNumberKeys } from "../../shared/review/number-keys.ts";
import { type Files, fileOf } from "./files.ts";
import { Pencil, type Pens } from "./Pencil.tsx";

export function Choices(props: {
  step: StepId;
  answers: readonly SheetAnswer[];
  files: Files;
  source: Source;
  picked: string | undefined;
  /** Absent once the step is answered. */
  onPick?: ((id: string) => void) | undefined;
  pens: Pens;
}) {
  const { step, answers, files, source, picked, onPick, pens } = props;
  const list = useRef<HTMLUListElement>(null);
  useNumberKeys(
    list,
    answers.map(({ id }) => id),
    onPick,
  );
  const pictured = answers.some(({ file }) => file);
  const tall = answers.every(({ file }) => {
    const media = file && files.media.find(({ path }) => path === file);
    return media && (media.h ?? 0) > (media.w ?? 0);
  });
  return (
    <ul
      ref={list}
      className="choices"
      data-pictures={pictured ? (tall ? "tall" : "wide") : undefined}
      style={{ "--choices": answers.length } as CSSProperties}
    >
      {answers.map((answer, i) => {
        const { id, title, line, file } = answer;
        const mine = picked === id;
        return (
          // The whole card takes a click; its button is what the keyboard and a reader press.
          // biome-ignore lint/a11y/useKeyWithClickEvents: the button and the number keys do the same
          <li
            key={id}
            className="choice"
            data-picked={mine ? "" : undefined}
            data-open={onPick ? "" : undefined}
            onClick={(event) => {
              const target = event.target as HTMLElement;
              if (target.closest("button, textarea, a, video, audio, .pencil-note")) return;
              // Words being marked to copy are not a pick.
              if (!window.getSelection()?.isCollapsed) return;
              onPick?.(id);
            }}
          >
            {pictured && (
              <div className="choice-made" style={shapeOf(files.media, file)}>
                {file && (
                  <FileMedia file={fileOf(files, file)} source={source} alt={`Picture: ${title}`} />
                )}
              </div>
            )}
            <h2>
              {onPick ? (
                <button
                  type="button"
                  className="choice-name"
                  id={pickId(id)}
                  aria-pressed={mine}
                  aria-keyshortcuts={String(i + 1)}
                  onClick={() => onPick(id)}
                >
                  <Name number={i + 1} title={title} />
                  <span className="choice-state">{mine ? "Your pick" : "Pick"}</span>
                </button>
              ) : (
                <span className="choice-name">
                  <Name number={i + 1} title={title} />
                  {mine && <span className="choice-state">Your pick</span>}
                </span>
              )}
            </h2>
            <p className="choice-line" dir="auto">
              {line}
            </p>
            <div className="choice-foot">
              <Pencil at={{ step, answer: id }} on={title} pens={pens} />
            </div>
          </li>
        );
      })}
    </ul>
  );
}

const Name = ({ number, title }: { number: number; title: string }) => (
  <>
    <span className="choice-number" aria-hidden="true">
      {number}
    </span>
    <span className="choice-title" dir="auto">
      {title}
    </span>
  </>
);

/** Its place is kept in its own shape before it has loaded. */
function shapeOf(media: readonly ShownMedia[], path: string | undefined): CSSProperties {
  const { w, h } = media.find((one) => one.path === path) ?? {};
  return w && h ? ({ "--ratio": w / h } as CSSProperties) : {};
}
