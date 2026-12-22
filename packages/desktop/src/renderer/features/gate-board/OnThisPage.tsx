/** Jumps to each moment or file, when there is more than one. */
export function OnThisPage(props: {
  entries: readonly { id: string; label: string }[];
  onJump(id: string): void;
}) {
  const { entries } = props;
  if (entries.length < 2) return null;
  return (
    <nav aria-label="On this page">
      {/* A long list closes to one tab stop: it stands between the note and the verdicts. */}
      <details open={entries.length <= 8}>
        <summary>On this page ({entries.length})</summary>
        <ul>
          {entries.map((entry) => (
            <li key={entry.id}>
              <button type="button" className="quiet jump" onClick={() => props.onJump(entry.id)}>
                {entry.label}
              </button>
            </li>
          ))}
        </ul>
      </details>
    </nav>
  );
}
