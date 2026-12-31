/**
 * The two places of Explore, always over it: the canvas with all that was found, and the ways to
 * choose from. He goes from one to the other; the page never does it for him. Beside them, one line
 * says what his likes do.
 */

export type Spot = "canvas" | "ways";

export const likesLine = (likes: number) =>
  likes === 1 ? "1 like. The Director has it." : `${likes} likes. The Director has them.`;

export function Two(props: {
  at: Spot;
  finds: number;
  fresh: number;
  ways: number;
  /** The ways wait for his answer. */
  yours: boolean;
  /** They are of a round that he sent back. */
  old: boolean;
  likes: number;
  /** Gets the place at its end, where the canvas has its keys: over it they would lie on the finds. */
  keys(place: HTMLElement | null): void;
  onGo(at: Spot): void;
}) {
  const { at, finds, fresh, ways, yours, old, likes, keys, onGo } = props;
  const place = (spot: Spot, name: string, count: string, sign: React.ReactNode, off = false) => (
    <button
      type="button"
      className="bare spots-place"
      data-spot={spot}
      aria-current={at === spot ? "page" : undefined}
      disabled={off}
      onClick={() => onGo(spot)}
    >
      <b>{name}</b> <span className="spots-count">{count}</span> {sign}
    </button>
  );
  return (
    <div className="spots-bar">
      <nav className="spots" aria-label="The two places of Explore">
        {place(
          "canvas",
          "Canvas",
          `${finds} ${finds === 1 ? "find" : "finds"}`,
          fresh > 0 && at !== "canvas" && <em data-tone="new">{fresh} new</em>,
        )}
        {place(
          "ways",
          "Ways",
          ways === 0 ? "not ready yet" : String(ways),
          yours && at !== "ways" ? (
            <em data-tone="yours">Your turn</em>
          ) : (
            old && <em data-tone="team">New ones are being made</em>
          ),
          ways === 0,
        )}
      </nav>
      {likes > 0 && (
        <p className="spots-likes" role="status">
          {likesLine(likes)}
        </p>
      )}
      <div ref={keys} className="spots-keys" />
    </div>
  );
}
