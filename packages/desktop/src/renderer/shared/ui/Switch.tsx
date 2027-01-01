/** One thing that is on or off. */
export function Switch(props: { name: string; on: boolean; onSwitch(on: boolean): void }) {
  const { name, on, onSwitch } = props;
  return (
    <button
      type="button"
      className="bare switch"
      role="switch"
      aria-label={name}
      aria-checked={on}
      onClick={() => onSwitch(!on)}
    >
      <span />
    </button>
  );
}
