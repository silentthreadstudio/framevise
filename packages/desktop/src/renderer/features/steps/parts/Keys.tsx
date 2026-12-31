/** The buttons that send and answer: the same in the box and at the foot of the panel. */
import { Fragment } from "react";
import type { Main } from "./StepBar.tsx";

export function Keys({ keys }: { keys: readonly Main[] }) {
  if (keys.length === 0) return null;
  // One alone needs no more words than its own.
  const told = keys.length > 1;
  return (
    <div className="keys" data-two={keys.length > 1 ? "" : undefined}>
      {keys.map((key) => (
        <Fragment key={key.className ?? key.tone}>
          <button
            // One button stays itself while its words change, so that it keeps the keyboard.
            type="button"
            className={`bare key ${key.className ?? ""}`}
            data-tone={key.tone}
            disabled={key.disabled}
            title={key.title}
            aria-description={told ? key.under : undefined}
            onClick={key.onPress}
          >
            {key.label}
          </button>
          {told && key.under && (
            <small aria-hidden="true" className="key-under">
              {key.under}
            </small>
          )}
        </Fragment>
      ))}
    </div>
  );
}
