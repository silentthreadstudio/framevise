/** The keys of a room, each with what it does. */

export type KeyOf = readonly [names: readonly string[], does: string];

/** Those of the player itself, in every room. */
export const playerKeys = (numbered: boolean): KeyOf[] => [
  [["Space"], "play or pause"],
  ...(numbered
    ? ([
        [["←", "→"], "one frame"],
        [["Shift"], "with an arrow, one second"],
        [["Home", "End"], "first and last"],
      ] satisfies KeyOf[])
    : []),
];

export function KeyList({ keys }: { keys: readonly KeyOf[] }) {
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
