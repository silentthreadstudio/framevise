/**
 * The first screen: he writes his idea, one press copies a line for his chat, and the page says what
 * to do next. Films start in the chat; the first one is opened here as soon as it is there.
 */
import { useEffect, useRef, useState } from "react";
import { Icon } from "../../../shared/ui/index.ts";
import { Bar } from "../parts/Bar.tsx";
import { FIRST_GROUND } from "../parts/ground.ts";
import { Page } from "../parts/Page.tsx";
import { Drawings } from "./Drawings.tsx";
import { HOSTS, keepHost, readHost, readyLine } from "./host.ts";
import type { Listed } from "./listed.ts";

/** So long after his last letter he is still writing, and nothing takes the window from him. */
export const TYPING_MS = 4_000;

export function First({
  first,
  onOpen,
}: {
  /** The first film, once there is one. */
  first: Listed | undefined;
  onOpen(gateId: string): void;
}) {
  const [idea, setIdea] = useState("");
  const [host, setHost] = useState(readHost);
  /** The line that is on the clipboard, or that he has to copy by hand. */
  const [copied, setCopied] = useState<{ line: string; idea: string; by: boolean }>();
  const typed = useRef(0);
  const field = useRef<HTMLTextAreaElement>(null);
  const name = HOSTS[host];
  const text = idea.trim();
  const fresh = text !== "" && text !== copied?.idea;

  useEffect(() => field.current?.focus({ preventScroll: true }), []);

  const open = first?.gateId;
  // What he has not copied yet is his: it is never thrown away for him.
  useEffect(() => {
    if (!open || fresh) return;
    const go = () => {
      const left = typed.current + TYPING_MS - Date.now();
      if (left <= 0) return onOpen(open);
      timer = setTimeout(go, left);
    };
    let timer = setTimeout(go, 0);
    return () => clearTimeout(timer);
  }, [open, fresh, onOpen]);

  const copy = () => {
    if (!text) return;
    const line = readyLine(text);
    const done = (by: boolean) => () => setCopied({ line, idea: text, by });
    navigator.clipboard.writeText(line).then(done(false), done(true));
  };

  const state = open ? "here" : copied && !fresh ? (copied.by ? "by-hand" : "copied") : "write";
  const sent = state === "copied" || state === "by-hand";

  return (
    <>
      <Page wide ground={FIRST_GROUND}>
        <h2 className="first-title" data-state={state} role="status">
          {state === "here"
            ? "Your film is here."
            : state === "copied"
              ? "Copied. Now paste it."
              : state === "by-hand"
                ? "Copy this line, then paste it."
                : "Your film starts with one sentence."}
        </h2>
        {state === "here" ? (
          <p className="first-here" dir="auto">
            {first?.title} is waiting. Open it when you have finished writing.
          </p>
        ) : (
          <ol className="first-steps">
            <li data-done={sent ? "" : undefined}>
              <b aria-hidden="true">{sent ? <Icon name="done" /> : "1"}</b>
              {sent ? "Your idea is written." : "Write your idea below."}
            </li>
            <li data-now={sent ? "" : undefined}>
              <b aria-hidden="true">2</b>
              {sent
                ? `Open ${name} in your films folder, press Command V, then Return.`
                : `Paste it into ${name}. It asks what it needs to know.`}
            </li>
            <li>
              <b aria-hidden="true">3</b>
              Your film opens here, step by step, and waits for your yes.
            </li>
          </ol>
        )}
        {sent && copied ? (
          <p className="first-line" dir="auto">
            {copied.line}
          </p>
        ) : (
          state === "write" && (
            <p className="first-once">
              First time? In your films folder, run <code>framevise install --host {host}</code>{" "}
              once.
            </p>
          )
        )}
      </Page>
      <div className="step-dock">
        <Drawings />
        <Bar
          selected={{ name: `For ${name}` }}
          writing={fresh}
          field={{
            ref: field,
            value: idea,
            placeholder: "Write your idea, like: a film about why ice floats",
            label: "Your idea for a film",
            hint: "Return copies it.",
            max: 2000,
            onText: (next) => {
              typed.current = Date.now();
              setIdea(next);
            },
            onKeyDown: (event) => {
              typed.current = Date.now();
              if (event.nativeEvent.isComposing) return;
              if (event.key !== "Enter" || event.shiftKey) return;
              event.preventDefault();
              copy();
            },
          }}
          actions={[
            {
              id: "host",
              label: `Use ${HOSTS[host === "claude" ? "opencode" : "claude"]}`,
              whileWriting: true,
              onPress: () => {
                const other = host === "claude" ? "opencode" : "claude";
                keepHost(other);
                setHost(other);
                field.current?.focus();
              },
            },
          ]}
          main={
            open && !fresh
              ? { label: "Open it", tone: "go", onPress: () => onOpen(open) }
              : sent
                ? { label: "Copy it again", tone: "light", onPress: copy }
                : { label: "Copy it", tone: "write", disabled: !text, onPress: copy }
          }
        />
      </div>
    </>
  );
}
