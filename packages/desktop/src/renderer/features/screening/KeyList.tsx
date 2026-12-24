/** The room's keys, written where the decision is. */

export function KeyList(props: {
  numbered: boolean;
  /** What F, T and B do here, when there is more than one to choose from. */
  choices: { formats: boolean; takes: boolean; beats: boolean };
}) {
  const { numbered, choices } = props;
  const keys: [string[], string][] = [
    [["Space"], "play or pause"],
    ...(numbered
      ? ([
          [["←", "→"], "one frame"],
          [["Shift"], "with an arrow, one second"],
          [["Home", "End"], "first and last"],
        ] as [string[], string][])
      : []),
    [["M"], "mute"],
    [["L"], "fold or open the lanes"],
    [["N"], "fold or open the notes"],
    ...(choices.formats ? ([[["F"], "next format"]] as [string[], string][]) : []),
    ...(choices.takes ? ([[["T"], "next take"]] as [string[], string][]) : []),
    ...(choices.beats ? ([[["B"], "next beat"]] as [string[], string][]) : []),
  ];
  return (
    <dl className="keys">
      {keys.map(([names, does]) => (
        <div key={does}>
          <dt>
            {names.map((name) => (
              <kbd key={name}>{name}</kbd>
            ))}
          </dt>
          <dd>{does}</dd>
        </div>
      ))}
    </dl>
  );
}
