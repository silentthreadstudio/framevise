/** After a decision: the next gate waiting on the owner. It is offered, never opened by itself. */
import { stepTitle, words } from "../words.ts";
import { count } from "./model.ts";

export interface Waiter {
  film: string;
  stage: string;
  gateId: string;
  title?: string;
}

export function NextUp(props: {
  waiting: readonly Waiter[] | undefined;
  onOpen(gateId: string | null): void;
}) {
  const { waiting, onOpen } = props;
  if (!waiting) return null;
  const [next] = [...waiting].sort((a, b) => a.film.localeCompare(b.film));
  return (
    <div className="next-up">
      <h3 className={next ? "yours" : undefined}>
        {next ? `${count(waiting.length, "review")} still waiting` : "Nothing else waits on you"}
      </h3>
      {next ? (
        <button type="button" onClick={() => onOpen(next.gateId)}>
          Next: {stepTitle(next.stage)}, {next.title ?? words(next.film)}
        </button>
      ) : (
        <button type="button" onClick={() => onOpen(null)}>
          Back to all films
        </button>
      )}
    </div>
  );
}
