/** The buttons that send and answer: the same in the box and at the foot of the panel. */
import type { Main } from "./StepBar.tsx";

export function Keys({ keys }: { keys: readonly Main[] }) {
  if (keys.length === 0) return null;
  return (
    <div className="keys" data-two={keys.length > 1 ? "" : undefined}>
      {keys.map((key) => (
        <button
          // One button stays itself while its words change, so that it keeps the keyboard.
          key={key.className ?? key.tone}
          type="button"
          className={`bare key ${key.className ?? ""}`}
          data-tone={key.tone}
          disabled={key.disabled}
          title={key.title}
          onClick={key.onPress}
        >
          {key.label}
        </button>
      ))}
    </div>
  );
}
