/**
 * The ideas as cards to compare: one column each, with its picture when it has one, its sentence,
 * what stays in it and the critic's word. The rest is under More. Keys 1 to 9 pick. Every word here
 * comes from a file and is drawn as text.
 */
import type { GateOption, RoomFile, RoomSubmission } from "@framevise/spec";
import { type CSSProperties, useEffect, useRef } from "react";
import { FileMedia, type Source, TextBody, useText } from "../../shared/review/Files.tsx";
import { CONCEPT_FILE, type Idea, ideaPictures, readIdeas } from "../../shared/review/ideas.ts";
import { Button, Notice } from "../../shared/ui/index.ts";
import { doubt, ideaTitle } from "../../shared/words.ts";
import { recordPath, SketchState, type Told } from "./Sketches.tsx";

const ideaId = (id: string) => `idea-${id}`;
const pickId = (id: string) => `pick-${id}`;

export const IDEAS_UNREAD =
  "concept.json could not be read as ideas, so it is shown as written, with no critic's word.";

type Critic = NonNullable<RoomSubmission["critics"]>[number];

export interface IdeasProps {
  /** What the gate offers; a concept that offers nothing is still read. */
  options: readonly GateOption[];
  submission: RoomSubmission | undefined;
  source: Source;
  picked: string | undefined;
  /** Absent once the gate is decided. */
  onPick?: (id: string) => void;
}

export function Ideas(props: IdeasProps) {
  const { options, submission, source, picked, onPick } = props;
  const files = submission?.files ?? [];
  const concept = files.find((file) => file.path === CONCEPT_FILE);
  const read = useText(concept, source);
  const ideas = read.text === undefined || read.cut ? undefined : readIdeas(read.text);
  const unread = concept && read.text !== undefined && !ideas;
  const offered: IdeasProps["options"] =
    options.length > 0 ? options : (ideas ?? []).map(({ id }) => ({ id, line: "" }));
  const cards = offered.map(({ id, line, sketch }, i) => ({
    told: sketch,
    id,
    line,
    number: i + 1,
    idea: ideas?.find((idea) => idea.id === id),
    pictures: ideaPictures(files, id),
    record: files.find((file) => file.path === recordPath(id)),
    critic: submission?.critics?.find((critic) => critic.id === id),
  }));
  const pictured = cards.some((card) => card.pictures.length > 0);
  // Beside sketches, a column with none keeps the sketch's place, so that the words stay level.
  const sketched = cards.some((card) => card.pictures.some((file) => file.kind === "video"));
  const judged = Boolean(submission?.critics);

  const list = useRef<HTMLDivElement>(null);
  const keys = useRef({ cards, onPick });
  keys.current = { cards, onPick };
  useEffect(() => {
    const press = (event: KeyboardEvent) => {
      const { cards, onPick } = keys.current;
      const card = cards[Number(event.key) - 1];
      if (!onPick || !card || event.metaKey || event.ctrlKey || event.altKey || event.repeat)
        return;
      const target = event.target as HTMLElement;
      // A digit typed into a note is a digit; a screen that is shut takes no keys.
      if (
        target.closest("textarea, input:not([type=range]), select") ||
        list.current?.closest("[inert]")
      )
        return;
      event.preventDefault();
      onPick(card.id);
      // Focus goes with the pick, so the card is brought into view and read out with its doubts.
      document.getElementById(pickId(card.id))?.focus();
    };
    window.addEventListener("keydown", press);
    return () => window.removeEventListener("keydown", press);
  }, []);

  return (
    <>
      {unread && (
        <section className="file" aria-label="The details as written">
          <Notice tone="bad">{IDEAS_UNREAD}</Notice>
          <TextBody path={CONCEPT_FILE} read={read} />
        </section>
      )}
      <div
        className="ideas"
        ref={list}
        data-pictures={pictured ? "" : undefined}
        // Columns line up row by row only when no idea has a picture, or every one has its place.
        data-aligned={
          !pictured ||
          cards.every(
            (card) => card.pictures.length > 0 || (sketched && (card.record || card.told)),
          )
            ? ""
            : undefined
        }
      >
        {cards.map((card) => (
          <Card
            sketched={sketched}
            key={card.id}
            {...card}
            source={source}
            judged={judged}
            picked={picked === card.id}
            {...(onPick ? { onPick } : {})}
          />
        ))}
      </div>
      {concept && !unread && (
        <details className="as-written">
          <summary>The details as written</summary>
          <TextBody path={CONCEPT_FILE} read={read} />
        </details>
      )}
    </>
  );
}

function Card(props: {
  id: string;
  line: string;
  number: number;
  idea: Idea | undefined;
  pictures: readonly RoomFile[];
  record: RoomFile | undefined;
  told: Told | undefined;
  sketched: boolean;
  critic: Critic | undefined;
  judged: boolean;
  source: Source;
  picked: boolean;
  onPick?: (id: string) => void;
}) {
  const { id, line, number, idea, pictures, record, told, critic, judged, picked, onPick } = props;
  const empty = pictures.length === 0;
  const state = <SketchState told={told} record={record} shown={!empty} source={props.source} />;
  const title = ideaTitle(id, number);
  const titleId = `${ideaId(id)}-title`;
  const wordId = `${ideaId(id)}-critic`;
  const spoken = critic || judged ? wordId : undefined;
  const framed = empty && props.sketched && (record !== undefined || told !== undefined);
  const card = useRef<HTMLElement>(null);
  // Each sketch's play key and position say whose they are: their own words, then the idea's.
  useEffect(() => {
    const keys = card.current?.querySelectorAll(".sketch button, .sketch input") ?? [];
    for (const [i, key] of keys.entries()) {
      key.id = `${titleId}-key-${i}`;
      key.setAttribute("aria-labelledby", `${key.id} ${titleId}`);
    }
  });
  return (
    // The whole card takes a click; the button in it is what the keyboard and a reader press.
    // biome-ignore lint/a11y/useKeyWithClickEvents: the Pick button and the number keys do the same
    <article
      ref={card}
      className="idea"
      id={ideaId(id)}
      tabIndex={-1}
      aria-labelledby={titleId}
      aria-describedby={spoken}
      data-picked={picked ? "" : undefined}
      style={{ "--idea": number } as CSSProperties}
      onClick={(event) => {
        const target = event.target as HTMLElement;
        if (target.closest("button, summary, details, video, a, .sketch")) return;
        // Words being marked to copy are not a pick.
        if (!window.getSelection()?.isCollapsed) return;
        onPick?.(id);
      }}
    >
      <header>
        <span className="idea-number" aria-hidden="true">
          {number}
        </span>
        <h2 id={titleId} dir="auto">
          <span className="sr-only">Idea {number}: </span>
          {title}
        </h2>
        {idea?.feeling && (
          <p className="idea-feeling" dir="auto">
            <span className="idea-label">Feeling</span> {idea.feeling}
          </p>
        )}
        {empty && !framed && state}
      </header>
      {framed && <div className="idea-pictures idea-empty">{state}</div>}
      {!empty && (
        <div className="idea-pictures">
          {pictures.map((file) => (
            <FileMedia key={file.path} file={file} source={props.source} silent />
          ))}
          {state}
        </div>
      )}
      <p className="idea-sentence" dir="auto">
        {idea?.sentence ?? line}
      </p>
      <p className="idea-stays" dir="auto">
        {idea && (
          <>
            <span className="idea-label">What stays</span> {idea.carrier}
          </>
        )}
      </p>
      <div>{spoken && <Word id={wordId} critic={critic} />}</div>
      <div>{idea && <More idea={idea} line={line} title={title} />}</div>
      <div className="idea-pick">
        {onPick ? (
          <Button
            id={pickId(id)}
            aria-pressed={picked}
            aria-keyshortcuts={number <= 9 ? String(number) : undefined}
            aria-describedby={spoken}
            onClick={() => onPick(id)}
          >
            {picked ? "Picked" : "Pick this one"}
            <span className="sr-only">: {title}</span>
            {number <= 9 && <kbd>{number}</kbd>}
          </Button>
        ) : (
          picked && <p className="picked">Picked</p>
        )}
      </div>
    </article>
  );
}

/** What the critic said, in words. A suggested cut is no failed question. */
function Word({ id, critic }: { id: string; critic: Critic | undefined }) {
  const doubts = critic?.failed.filter(({ question }) => question !== "feeling") ?? [];
  const cuts = critic?.failed.filter(({ question }) => question === "feeling") ?? [];
  return (
    <div className="critic-word" id={id} data-part="critic">
      {!critic && <p className="critic-head">No critic's word on this idea</p>}
      {critic && doubts.length === 0 && (
        <p className="critic-head">
          {cuts.length > 0 ? "Passes, with a suggested cut" : "Passes every question"}
        </p>
      )}
      {doubts.map(({ question, why }) => (
        <div key={`${question} ${why}`}>
          <p className="critic-head">{doubt(question)}</p>
          <p dir="auto">{why}</p>
        </div>
      ))}
      {cuts.map(({ why }) => (
        <div key={why}>
          {doubts.length > 0 && <p className="critic-head">A suggested cut</p>}
          <p dir="auto">{why}</p>
        </div>
      ))}
      {critic?.by === "author" && (
        <p className="muted">Judged by its author, not a separate critic.</p>
      )}
    </div>
  );
}

function More({ idea, line, title }: { idea: Idea; line: string; title: string }) {
  const rows: [string, string][] = [
    ["The tension", idea.tension],
    ["Technique", idea.technique],
    ["How it moves", idea.grammar],
    ["Music", idea.music],
    ["Medium", idea.medium],
    ["The bar to reach", idea.bar],
    ["Limits", idea.limits],
    ["What drives the picture", idea.drivenBy],
  ];
  if (line && line !== idea.sentence) rows.unshift(["As offered", line]);
  return (
    <details className="idea-more">
      <summary>
        More<span className="sr-only"> about {title}</span>
      </summary>
      <dl>
        {rows.map(([label, said]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd dir="auto">{said}</dd>
          </div>
        ))}
        <div>
          <dt>Real material</dt>
          <dd dir="auto">
            {idea.material.length === 0
              ? "None"
              : idea.material.map((m) => (
                  <span key={`${m.what} ${m.path ?? m.url}`} className="material">
                    {m.what}
                    <span className="muted">
                      {m.url ? ` (${m.url})` : " (in the film's folder)"}
                    </span>
                  </span>
                ))}
          </dd>
        </div>
      </dl>
    </details>
  );
}
