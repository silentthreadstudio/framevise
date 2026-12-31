/**
 * What the Director would like to have for this film: a tool of another maker, what it is for, and
 * one press that gets it. In the panel it is a card under the talk; the closed box says it in a line.
 */
import { Icon } from "../../../shared/ui/index.ts";
import { sizeOf, tryNext } from "../tools/model.ts";
import { Meter } from "../tools/Tools.tsx";
import type { Suggested } from "./use-suggest.ts";

const nameOf = ({ tool, of }: Suggested) => tool?.name ?? of.tool;

/** How it stands, in a few words. */
function title(one: Suggested): string {
  const name = nameOf(one);
  if (one.state === "installing") return `${name}: installing`;
  if (one.state === "ready") return `${name}: ready. The Director goes on.`;
  if (one.state === "failed") return `${name}: did not install`;
  return `The Director suggests ${name}`;
}

export function Suggest({ of: one }: { of: Suggested | undefined }) {
  if (!one) return null;
  const { state, of, tool, trouble, busy } = one;
  const size = sizeOf(of);
  // The name alone; what more there is to say of the maker stands under Tools.
  const by = of.by?.split(",")[0];
  const from = [size, by && (size ? `from ${by}` : `From ${by}`)].filter(Boolean).join(" ");
  return (
    <section className="suggest" data-state={state} aria-label="A tool for this film">
      <h3 role="status">
        <Icon name={state === "ready" ? "done" : "tools"} />
        {title(one)}
      </h3>
      {(state === "open" || state === "failed") && (
        <>
          <p dir="auto">{of.why}</p>
          {from && <p className="suggest-from">{from}</p>}
        </>
      )}
      {state === "installing" && tool && <Meter tool={tool} />}
      {(trouble || state === "failed") && (
        <p className="suggest-wrong" role="alert">
          {trouble ?? (tool ? tryNext(tool) : "Try again.")}
        </p>
      )}
      {state !== "ready" && (
        <div className="suggest-keys">
          {state === "installing" ? (
            <button type="button" className="bare box-see" aria-disabled={busy} onClick={one.stop}>
              Stop
            </button>
          ) : (
            <>
              <button
                type="button"
                className="bare suggest-get"
                aria-disabled={busy}
                onClick={one.install}
              >
                {state === "failed" ? "Try again" : "Install"}
              </button>
              <button
                type="button"
                className="bare suggest-no"
                aria-disabled={busy}
                onClick={one.decline}
              >
                Not for this film
              </button>
            </>
          )}
        </div>
      )}
    </section>
  );
}

/** The same on the closed box; the panel has the rest. */
export function SuggestLine({ of: one, look }: { of: Suggested | undefined; look(): void }) {
  if (!one) return null;
  const { state, tool } = one;
  const { bytes = 0, of = 0 } = (state === "installing" && tool?.progress) || {};
  return (
    <p className="box-line" data-suggest={state} role="status">
      <Icon name={state === "ready" ? "done" : "tools"} />
      <strong>
        {title(one)}
        {/* Not read out each time it counts. */}
        {bytes < of && <span aria-hidden="true"> {Math.floor((bytes / of) * 100)}%</span>}
      </strong>
      {state !== "ready" && (
        <button type="button" className="bare box-see" onClick={look}>
          See it
        </button>
      )}
    </p>
  );
}
