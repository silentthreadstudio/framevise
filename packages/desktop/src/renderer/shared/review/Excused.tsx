/** Where small text is not checked: the engine's list, in the words the gate page uses too. */
import { excusedWords, type RoomExcused } from "@framevise/spec";
import { Notice } from "../../shared/ui/index.ts";

/** One line per scene that opens to its areas; quiet, and nothing where there is nothing. */
export function ExcusedScenes({ excused }: { excused: RoomExcused | undefined }) {
  if (!excused) return null;
  const { scenes, also } = excusedWords(excused);
  return (
    <div className="excused">
      {scenes.map(({ scene, line, areas }) => (
        <details className="notice" key={scene}>
          <summary>{line}</summary>
          <Lines lines={areas} />
        </details>
      ))}
      {also.map((said) => (
        <p className="notice" key={said}>
          {said}
        </p>
      ))}
    </div>
  );
}

/** For wide areas and unlisted ones: it stands over Approve and holds nothing back. */
export function ExcusedWarning({ excused }: { excused: RoomExcused | undefined }) {
  const warning = excused && excusedWords(excused).warning;
  if (!warning) return null;
  return (
    <Notice as="div" tone="bad" id={EXCUSED_ID} className="excused-wide">
      <p>
        <strong>{warning.lead}</strong>
      </p>
      <Lines lines={warning.lines} />
    </Notice>
  );
}

export const EXCUSED_ID = "excused-wide";

/** `ids`, and the warning's while there is one, so that Approve is read out with it. */
export const describedBy = (ids: string, excused: RoomExcused | undefined) =>
  excused && excusedWords(excused).warning ? `${ids} ${EXCUSED_ID}` : ids;

function Lines({ lines }: { lines: readonly string[] }) {
  return (
    <ul>
      {lines.map((said, i) => (
        // Two areas of a scene may read alike, and the list never changes in place.
        // biome-ignore lint/suspicious/noArrayIndexKey: the words are all a line has
        <li key={i}>{said}</li>
      ))}
    </ul>
  );
}
