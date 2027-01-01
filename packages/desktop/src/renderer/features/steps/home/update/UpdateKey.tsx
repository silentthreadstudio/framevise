/**
 * A new version, at the right end of the top: the button that says so and how far it is, the card under
 * it, and after the update the word that it is here. Nothing opens by itself but what went wrong.
 */
import { useContext, useEffect, useId, useRef, useState } from "react";
import type { UpdateState } from "../../../../../preload/bridge.ts";
import { Icon } from "../../../../shared/ui/index.ts";
import { Snippet } from "../Snippet.tsx";
import { type Update, UpdateContext } from "./use-update.ts";

type Offer = NonNullable<UpdateState["offer"]>;

/** How often an open card looks whether the team still works. */
const LOOK_MS = 5_000;

const percent = (done = 0) => `${Math.floor(done * 100)}\u00a0%`;

const SAYS: Record<Offer["stage"], (offer: Offer) => string> = {
  there: ({ version }) => `Update to ${version}`,
  fetching: ({ version, done }) => `Getting ${version}, ${percent(done)}`,
  checking: ({ version }) => `Checking ${version}`,
  waiting: ({ version }) => `${version} waits for the team`,
  placing: ({ version }) => `Updating to ${version}`,
};

export function UpdateKey() {
  const { state, ask } = useContext(UpdateContext);
  if (state?.offer) return <Offered offer={state.offer} ask={ask} />;
  if (!state?.now) return null;
  return (
    <p className="update-now" role="status">
      <Icon name="done" />
      You have {state.has} now
      <button type="button" className="bare" onClick={() => void ask("news")}>
        What is new
      </button>
    </p>
  );
}

function Offered({ offer, ask }: { offer: Offer; ask: Update["ask"] }) {
  const { stage, failed } = offer;
  const [open, setOpen] = useState(failed !== undefined);
  const key = useRef<HTMLButtonElement>(null);
  const card = useRef<HTMLElement>(null);
  const title = useId();
  useEffect(() => {
    if (failed !== undefined) setOpen(true);
  }, [failed]);

  const close = () => {
    setOpen(false);
    key.current?.focus({ preventScroll: true });
  };
  useEffect(() => {
    if (!open) return;
    card.current?.focus({ preventScroll: true });
    void ask("look");
    const timer = setInterval(() => void ask("look"), LOOK_MS);
    // What he presses beside it is what he wants: the keyboard goes there, not back to the button.
    const beside = ({ target }: PointerEvent) => {
      const at = target as Node;
      if (!card.current?.contains(at) && !key.current?.contains(at)) setOpen(false);
    };
    addEventListener("pointerdown", beside);
    return () => {
      clearInterval(timer);
      removeEventListener("pointerdown", beside);
    };
  }, [open, ask]);

  return (
    <div className="update">
      <button
        ref={key}
        type="button"
        className="bare update-key"
        data-stage={stage}
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => setOpen(!open)}
      >
        {stage === "there" ? <Icon name="update" /> : <i className="at-work" />}
        {SAYS[stage](offer)}
      </button>
      {open && (
        <section
          ref={card}
          className="update-card"
          role="dialog"
          aria-labelledby={title}
          tabIndex={-1}
          onKeyDown={(event) => event.key === "Escape" && close()}
        >
          <h2 id={title}>framevise {offer.version} is ready</h2>
          {offer.news.length > 0 && (
            <ul>
              {offer.news.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          )}
          <Says offer={offer} />
          <Keys {...{ offer, close, ask }} />
        </section>
      )}
    </div>
  );
}

/** What he should know before he presses, one thing at a time. */
function Says({ offer: { stage, done, busy, byHand, failed } }: { offer: Offer }) {
  if (byHand !== undefined) {
    return (
      <>
        <p className="update-say">
          Your Mac does not let Framevise replace itself where it is. Quit it, and paste this into
          your terminal.
        </p>
        <Snippet text={byHand} what="the line that updates framevise" />
      </>
    );
  }
  if (failed !== undefined) {
    return (
      <p className="update-say" role="alert">
        {failed}
      </p>
    );
  }
  if (stage === "waiting") {
    return (
      <p className="update-say">
        It is here, and waits until the team is done. Framevise then opens again by itself.
      </p>
    );
  }
  if (stage === "there") {
    return (
      <p className="update-say">
        {busy
          ? "The team is working on a film. Updating now would stop them."
          : "Your films and comments stay as they are. Open your chat again afterwards, so the Director is new too."}
      </p>
    );
  }
  return (
    <>
      <p className="update-say">You can go on meanwhile. Framevise opens again by itself.</p>
      <div className="meter">
        <progress value={stage === "fetching" ? (done ?? 0) : 1} max={1} aria-label="Update" />
      </div>
    </>
  );
}

function Keys(props: { offer: Offer; close(): void; ask: Update["ask"] }) {
  const { offer, close, ask } = props;
  const { stage, busy, byHand, failed } = offer;
  const comes = stage !== "there";
  const later = () => {
    if (failed !== undefined) void ask("stop");
    close();
  };
  const go = () => {
    void ask("now");
    close();
  };
  return (
    <div className="update-keys">
      {!comes && byHand === undefined && (
        <button type="button" className="bare" data-go="" onClick={go}>
          {failed !== undefined ? "Try again" : busy ? "Update when they are done" : "Update now"}
        </button>
      )}
      {comes && (
        <button type="button" className="bare" onClick={() => void ask("stop")}>
          {stage === "waiting" ? "Do not update" : "Stop"}
        </button>
      )}
      <button type="button" className="bare" onClick={later}>
        {comes ? "Close" : "Later"}
      </button>
    </div>
  );
}
