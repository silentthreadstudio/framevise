/**
 * The research, in the order it is read: the owner's idea, what was found and asked, the documents,
 * then the measurements, folded. Every file's words become text or Markdown's own elements.
 */
import type { RoomFile } from "@framevise/spec";
import { type ReactNode, useEffect } from "react";
import {
  FileMedia,
  fileId,
  headed,
  type Read,
  type Source,
  size,
  useText,
} from "../../shared/review/Files.tsx";
import { breakable, Markdown } from "../../shared/review/Markdown.tsx";
import { named } from "../../shared/review/model.ts";
import { Notice, Paper } from "../../shared/ui/index.ts";
import {
  IDEA,
  isMedia,
  lifted,
  measuredFiles,
  measurementOf,
  readingOrder,
  SUBJECT,
  titleOf,
  WORDS,
} from "./research-rules.ts";

/** The engine marks what is not plain text `other`: it cannot be shown. */
const unshowable = (file: RoomFile) => file.kind === "other";

/** The files as the decision counts them: each is waited for, and then shown or ticked for. */
export const counted = (files: readonly RoomFile[]): RoomFile[] =>
  files.map((file) => (unshowable(file) ? { ...file, kind: "document" } : file));

/** What can be jumped to; `found` is what was lifted from the subject. */
export function researchEntries(
  files: readonly RoomFile[],
  subject: string,
  headings: ReadonlyMap<string, string>,
) {
  const plan = readingOrder(files);
  const entry = (file: RoomFile) => ({
    id: fileId(file.path),
    label: headings.get(file.path) ?? titleOf(named(file.path)),
  });
  const data = plan.others.some((file) => !isMedia(file));
  return [
    ...(plan.idea ? [{ id: fileId(IDEA), label: WORDS.idea }] : []),
    ...lifted(subject).sections.map(({ key, title }) => ({ id: `found-${key}`, label: title })),
    ...[...(plan.subject ? [plan.subject] : []), ...plan.documents].map(entry),
    ...(plan.measurements.length ? [{ id: "measurements", label: WORDS.measurements }] : []),
    ...plan.others.filter(isMedia).map(entry),
    ...(data ? [{ id: "others", label: WORDS.others }] : []),
  ];
}

/** Says a file cannot be shown, and counts it as one the owner must open himself. */
function Unshown({ file, source }: { file: RoomFile; source: Source }) {
  const { report, revision } = source;
  useEffect(() => report(file.path, "unchecked", revision), [report, file.path, revision]);
  return <p className="notice">{WORDS.unshown}</p>;
}

/** A file's words as `render` draws them, once they are read. */
function Words(props: {
  file: RoomFile;
  source: Source;
  read: Read;
  render(text: string): ReactNode;
}) {
  const { file, source, read } = props;
  // Cut is the file that grew past what is shown: ticked for, as one that cannot be shown is.
  const { report, revision } = source;
  useEffect(() => {
    if (read.cut) report(file.path, "unchecked", revision);
  }, [read.cut, report, file.path, revision]);
  if (read.error) return <p className="file-mark">Did not load: {read.error}</p>;
  if (read.text === undefined) return <p className="muted">Loading.</p>;
  if (read.text === "" && !read.cut) return <p className="muted">The file is empty.</p>;
  return (
    <>
      {read.cut && <Notice tone="bad">Only the start of this file is shown.</Notice>}
      {props.render(read.text)}
    </>
  );
}

/** One file, read and drawn. */
function Shown(props: { file: RoomFile; source: Source; render(text: string): ReactNode }) {
  const { file, source } = props;
  if (isMedia(file)) return <FileMedia file={file} source={source} />;
  if (unshowable(file)) return <Unshown file={file} source={source} />;
  return <TextOf {...props} />;
}

function TextOf(props: { file: RoomFile; source: Source; render(text: string): ReactNode }) {
  return <Words {...props} read={useText(props.file, props.source)} />;
}

/** A character that overrides the reading order is spelled out. */
const plain = (text: string) => text.replace(/[\u202a-\u202e\u2066-\u2069]/g, (c) => named(c));

const raw = (text: string) => (
  // A scrolling region has to take focus to be read by keyboard.
  // biome-ignore lint/a11y/noNoninteractiveTabindex: it scrolls
  <pre className="source raw" tabIndex={0}>
    {plain(text)}
  </pre>
);

function Small({ file }: { file: RoomFile }) {
  return (
    <p className="muted path">
      {breakable(named(file.path))} · {size(file.bytes)}
    </p>
  );
}

function Document(props: {
  file: RoomFile;
  source: Source;
  read?: Read;
  onHeading(path: string, heading: string): void;
}) {
  const { file, source, read, onHeading } = props;
  const title = titleOf(named(file.path));
  const held = useText(read || unshowable(file) ? undefined : file, source);
  const words = read ?? held;
  const rest = file.path === SUBJECT ? lifted(words.text ?? "").rest : (words.text ?? "");
  const { heading, body } = headed(rest, title);
  const known = words.text !== undefined;
  useEffect(() => {
    if (known) onHeading(file.path, heading);
  }, [known, heading, file.path, onHeading]);
  const shown = words.text === undefined ? words : { ...words, text: body || "\n" };
  return (
    <section className="research-part" id={fileId(file.path)} tabIndex={-1}>
      <Paper>
        <h2 dir="auto">{heading}</h2>
        {unshowable(file) ? (
          <Unshown file={file} source={source} />
        ) : (
          <Words
            file={file}
            source={source}
            read={words.text === "" ? words : shown}
            render={(text) => <Markdown text={text} rich />}
          />
        )}
        <Small file={file} />
      </Paper>
    </section>
  );
}

function Measurement(props: { id: string; files: RoomFile[]; source: Source; open: boolean }) {
  const { id, files, source } = props;
  const record = files.find((f) => f.path === `research/measurements/${id}/measurement.json`);
  const read = useText(record && !unshowable(record) ? record : undefined, source);
  const measured = measurementOf(read.text ?? "");
  const count = `${files.length} file${files.length === 1 ? "" : "s"}`;
  return (
    <details className="measure" {...(props.open ? { open: true } : {})}>
      <summary>
        Measurement: {named(id)}{" "}
        <span className="muted">
          {count}
          {measured.date ? `, ${named(measured.date)}` : ""}
        </span>
      </summary>
      {measuredFiles(files, measured).map(({ file, label }) => (
        <section className="research-part" key={file.path} id={fileId(file.path)} tabIndex={-1}>
          <h3>
            {label}
            {label ? " " : ""}
            <span className={label ? "muted path" : "path"}>{breakable(named(file.path))}</span>
          </h3>
          <Shown file={file} source={source} render={raw} />
        </section>
      ))}
    </details>
  );
}

export function Research(props: {
  files: readonly RoomFile[];
  source: Source;
  /** The subject's words, read by the board, which lists what was lifted from them. */
  subject: Read;
  /** The files the owner must open himself: what holds one is unfolded. */
  wanted: readonly string[];
  /** Told what heads a document's sheet, once it has been read. */
  onHeading(path: string, heading: string): void;
}) {
  const { files, source, subject, wanted, onHeading } = props;
  const plan = readingOrder(files);
  const sections = lifted(subject.text ?? "").sections;
  const data = plan.others.filter((file) => !isMedia(file));
  const open = (held: readonly RoomFile[]) => held.some((f) => wanted.includes(f.path));
  return (
    <div className="research">
      {plan.idea && (
        <section className="research-part idea-said" id={fileId(IDEA)} tabIndex={-1}>
          <h2>{WORDS.idea}</h2>
          <Shown
            file={plan.idea}
            source={source}
            render={(text) => (
              <div className="said-idea" dir="auto">
                {plain(text.trimEnd())}
              </div>
            )}
          />
        </section>
      )}
      {sections.length > 0 && (
        <Paper>
          {sections.map(({ key, title, body }) => (
            <section
              className={`research-part found ${key}`}
              key={key}
              id={`found-${key}`}
              tabIndex={-1}
            >
              <h2>{title}</h2>
              <Markdown text={body} rich />
              {key === "questions" && !/^\s*none\.?\s*$/i.test(body) && (
                <p className="muted">{WORDS.answer}</p>
              )}
            </section>
          ))}
        </Paper>
      )}
      {plan.subject && (
        <Document file={plan.subject} source={source} read={subject} onHeading={onHeading} />
      )}
      {plan.documents.map((file) => (
        <Document key={file.path} file={file} source={source} onHeading={onHeading} />
      ))}
      {plan.measurements.length > 0 && (
        <section className="research-part" id="measurements" tabIndex={-1}>
          <h2>{WORDS.measurements}</h2>
          <p className="muted">{WORDS.raw}</p>
          {plan.measurements.map(({ id, files }) => (
            <Measurement key={id} id={id} files={files} source={source} open={open(files)} />
          ))}
        </section>
      )}
      {plan.others.filter(isMedia).map((file) => (
        <section className="research-part" key={file.path} id={fileId(file.path)} tabIndex={-1}>
          <h2>{titleOf(named(file.path))}</h2>
          <FileMedia file={file} source={source} />
          <Small file={file} />
        </section>
      ))}
      {data.length > 0 && (
        <section className="research-part" id="others" tabIndex={-1}>
          <h2>{WORDS.others}</h2>
          {data.map((file) => (
            <details
              className="measure"
              key={file.path}
              {...(open([file]) || unshowable(file) ? { open: true } : {})}
            >
              <summary>
                <span className="path">{breakable(named(file.path))}</span>
              </summary>
              <section className="research-part" id={fileId(file.path)} tabIndex={-1}>
                <Shown file={file} source={source} render={raw} />
                <Small file={file} />
              </section>
            </details>
          ))}
        </section>
      )}
    </div>
  );
}
