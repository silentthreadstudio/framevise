/**
 * The answers side by side: what was made for each, large, then its name, which is the button that
 * picks it, and its line. Keys 1 to 3 pick too.
 */
import type { Note, SheetAnswer, ShownMedia, StepId } from "@framevise/spec";
import { type CSSProperties, type ReactNode, useRef } from "react";
import { FileMedia, type Source } from "../../shared/review/Files.tsx";
import { pickId, useNumberKeys } from "../../shared/review/number-keys.ts";
import { type Files, fileOf } from "./files.ts";
import { Notes } from "./Pencil.tsx";
import type { Pen } from "./use-pen.ts";

export function Choices(props: {
  step: StepId;
  answers: readonly SheetAnswer[];
  files: Files;
  source: Source;
  picked: string | undefined;
  /** Absent once the step is answered. */
  onPick?: ((id: string) => void) | undefined;
  pen: Pen;
  /** His notes on these answers that the engine has. */
  sent: readonly Note[];
  /** What is watched is held by its player: its picture with the keys under it, and its notes. */
  watched?: { picture(id: string): ReactNode; notes(id: string): ReactNode };
  /** The one that has the page to itself. */
  large?: string | undefined;
}) {
  const { step, answers, files, source, picked, onPick, pen, sent, watched, large } = props;
  const list = useRef<HTMLUListElement>(null);
  useNumberKeys(
    list,
    answers.map(({ id }) => id),
    onPick,
  );
  const pictured = answers.some(({ file }) => file);
  const ratios = answers.map(({ file }) => {
    const { w = 0, h = 0 } = files.media.find(({ path }) => path === file) ?? {};
    return w && h ? w / h : 2;
  });
  const widest = Math.max(...ratios);
  const shape = widest < 0.99 ? "tall" : widest < 1.2 ? "square" : "wide";
  return (
    <ul
      ref={list}
      className="choices"
      data-pictures={pictured ? shape : undefined}
      data-watched={watched ? "" : undefined}
      data-large={large === undefined ? undefined : ""}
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
            data-answer={id}
            data-picked={mine ? "" : undefined}
            data-open={onPick || pen.write ? "" : undefined}
            data-now={large === id ? "" : undefined}
            onClick={(event) => {
              const target = event.target as HTMLElement;
              if (target.closest("button, a, video, audio, .pencil-said, .frame, .clip-keys"))
                return;
              // Words being marked to copy are not a pick.
              if (!window.getSelection()?.isCollapsed) return;
              if (onPick) onPick(id);
              else pen.write?.({ at: { step, answer: id }, on: title });
            }}
          >
            {watched?.picture(id)}
            {pictured && !watched && (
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
              {watched ? (
                watched.notes(id)
              ) : (
                <Notes at={{ step, answer: id }} pen={pen} sent={sent} />
              )}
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
