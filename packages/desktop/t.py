def sub(p,a,b,n=1):
    s=open(p).read(); assert a in s,(p,a); open(p,'w').write(s.replace(a,b,n))
F='src/renderer/features/'
A='src/renderer/app/App.tsx'
sub(A,'import { useSyncExternalStore } from "react";','import { useEffect, useSyncExternalStore } from "react";')
sub(A,'  const state = useConnection(connection);\n','''  const state = useConnection(connection);
  useEffect(() => {
    document.title = titleOf(gateId);
  }, [gateId]);
''')
sub(A,'const STATES = {','''/** Which screen is up, for the window and for who switches between windows. */
export function titleOf(gateId: string | null): string {
  if (gateId === null) return "Films · framevise";
  const [film, ...stage] = gateId.split(".");
  return `Review ${stage.join(".")} · ${film} · framevise`;
}

const STATES = {''')
f=F+'films/Films.tsx'
sub(f,'import type { Job, RoomFilmSummary } from "@framevise/spec";\n','import type { Job, RoomFilmSummary } from "@framevise/spec";\nimport { useEffect, useRef } from "react";\n')
sub(f,'  return (\n    <main className="films">\n      <h1>Films</h1>','''  const heading = useRef<HTMLHeadingElement>(null);
  // Coming back from a gate takes away what had focus.
  useEffect(() => heading.current?.focus({ preventScroll: true }), []);
  return (
    <main className="films">
      <h1 ref={heading} tabIndex={-1}>
        Films
      </h1>''')
g=F+'gate-board/GateBoard.tsx'
# waiting screens
s=open(g).read()
a=s.index('function Waiting('); b=s.index('export interface BoardViewProps')
s=s[:a]+'''/** A gate that is not on screen yet, or cannot be. */
function Waiting(props: { gateId: string; title?: string; children: ReactNode }) {
  const film = filmOf(props.gateId);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus({ preventScroll: true }), []);
  return (
    <main className="board-waiting">
      <p className="muted">{film}</p>
      <h1 ref={heading} tabIndex={-1}>
        {props.title ?? `Review ${props.gateId.slice(film.length + 1)}`}
      </h1>
      <div role="status">{props.children}</div>
    </main>
  );
}

'''+s[b:]
a=s.index('    return (\n      <Waiting\n'); b=s.index('  return (\n    <BoardView')
s=s[:a]+'''    return (
      <Waiting gateId={gateId}>
        {detail.error ? (
          <p className="notice bad">Could not open this gate: {detail.error}</p>
        ) : state.status === "offline" ? (
          <p className="notice">
            The engine is not running. Any framevise command starts it, and this page connects by
            itself.
          </p>
        ) : (
          <p className="muted">Loading.</p>
        )}
      </Waiting>
    );
  }
'''+s[b:]
a=s.index('    return (\n      <main className="board-waiting">\n        <h1>Gate {gateId}'); b=s.index('  return <Board {...props} row={row} />;')
s=s[:a]+'''    return (
      <Waiting gateId={gateId} title="Nothing to review here">
        <p className="notice bad">
          The film {detail.film} has no gate called {gateId.slice(detail.film.length + 1)}.
        </p>
      </Waiting>
    );
  }
'''+s[b:]
s=s.replace('import { useEffect, useRef, useState } from "react";','import { type ReactNode, useEffect, useRef, useState } from "react";')
s=s.replace('''    heading.current?.focus({ preventScroll: true });
  }, []);
''','''    heading.current?.focus({ preventScroll: true });
  }, []);
  const decidable = row.gate.status === "pending";
  const wasDecidable = useRef(decidable);
  // The form leaves with the focus in it: the verdict takes it, and is read out once.
  useEffect(() => {
    if (wasDecidable.current === decidable) return;
    wasDecidable.current = decidable;
    const lost = !document.activeElement || document.activeElement === document.body;
    if (!decidable) document.getElementById(VERDICT_ID)?.focus();
    else if (lost) heading.current?.focus({ preventScroll: true });
  }, [decidable]);
''')
s=s.replace('''      busy.current = false;
      setSending(false);
''','''      busy.current = false;
      setSending(false);
      // The pressed button was disabled while sending, so focus fell off the page.
      requestAnimationFrame(() => {
        if (document.activeElement === document.body) {
          document.getElementById(DECISION_ID)?.focus({ preventScroll: true });
        }
      });
''')
s=s.replace('import { DECISION_ID, Decision } from "./Decision.tsx";','import { DECISION_ID, Decision, VERDICT_ID } from "./Decision.tsx";')
open(g,'w').write(s)
d=F+'gate-board/Decision.tsx'
sub(d,'export const DECISION_ID = "decision";','export const DECISION_ID = "decision";\nexport const VERDICT_ID = "verdict";')
sub(d,'''          <p>This gate was skipped in lab mode. There is nothing to decide.</p>''','''          <p id={VERDICT_ID} tabIndex={-1}>
            This gate was skipped in lab mode. There is nothing to decide.
          </p>''')
sub(d,'<div className="decided" role="status">\n      <p className="verdict" data-verdict={verdict}>','<div className="decided">\n      <p className="verdict" id={VERDICT_ID} tabIndex={-1} data-verdict={verdict}>')
n=F+'gate-board/Notices.tsx'
s=open(n).read()
def cut(s,start,end):
    a=s.index(start); b=s.index(end); return s[:a]+s[b:], s[a:b]
s,top=cut(s,'      {!props.online && (','      {props.lastAsked && (')
s,failed=cut(s,'      {props.failed && (','      {submission?.truncated && (')
s=s.replace('    <>\n','''    <>
      {/* There before it has anything to say, so what appears in it is announced. */}
      <div className="notices" role="status" aria-atomic="false">
'''+''.join('  '+l+'\n' if l else l for l in (top+failed).rstrip().split('\n'))+'      </div>\n',1)
open(n,'w').write(s)
sub('src/renderer/app/board.css','.board-waiting {','''.notices {
  display: grid;
  gap: 12px;
}

/* Empty, it takes no room and no gap, yet stays for what comes. */
.notices:empty {
  position: absolute;
}

.board-waiting {''')
t='test/renderer/shell.test.tsx'
sub(t,'import { App } from','import { App, titleOf } from')
sub(t,'expect(html).toContain("<h1>Films</h1>");','expect(html).toContain(\'<h1 tabindex="-1">Films</h1>\');')
sub(t,'expect(shell(harness(first.page.location.hash))).toContain("Gate tide-clock.styleframes");','''const html = shell(harness(first.page.location.hash));
    expect(html).toContain("tide-clock");
    expect(html).toContain("Review styleframes</h1>");''')
sub(t,'  test("tells subscribers','''  test("names the screen in the window's title", () => {
    expect(titleOf(null)).toBe("Films · framevise");
    expect(titleOf("tide-clock.styleframes")).toBe("Review styleframes · tide-clock · framevise");
  });

  test("tells subscribers''')
t='test/renderer/gate-board/board.test.tsx'
sub(t,'describe("the films list", () => {','''describe("a decided gate", () => {
  test("shows the verdict where focus can go, and offers no form", () => {
    const [row] = detail.gates;
    if (!row) throw new Error("no fixture");
    const decision = { verdict: "approve" as const, note: "Yes.", at: "2026-01-05T10:20:30Z" };
    const gate = { gate_id: "tide.styleframes", stage: "styleframes", status: "decided" as const };
    const html = renderToStaticMarkup(
      <BoardView
        gateId="tide.styleframes"
        detail={{ ...detail, gates: [{ ...row, gate: { ...gate, decision } }] }}
        client={client}
        online
        shape="loading"
        version="1"
      />,
    );
    expect(html).toMatch(/id="verdict" tabindex="-1"[^>]*>Approved</);
    expect(html).toContain("Yes.");
    expect(html).not.toContain("<form");
  });
});

describe("the films list", () => {''')
c='test/renderer/gate-board/app/scenario.cjs'
sub(c,'''  // An open still note holds''','''  await until("document.activeElement.id === 'verdict'", "focus on the verdict");
  await expect("document.title === 'Review concept · concept-film · framevise'", "the title");

  // Focus is never left on the page's body.
  await click(button("All films"));
  await until("document.activeElement.textContent === 'Films'", "focus on the films heading");
  await expect("document.title === 'Films · framevise'", "the films title");
  app.emit("open-url", { preventDefault() {} }, "framevise://gate/nobody.research");
  await until(
    "document.activeElement.textContent === 'Nothing to review here'",
    "focus on a gate that is not there",
  );

  // An open still note holds''')
