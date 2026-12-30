/** The whole team, at rest: they start when he does. */
import { Figure } from "../team/Figure.tsx";
import { TEAM } from "../team/team.ts";

export function Team() {
  return (
    <section className="team" aria-labelledby="team-line">
      <ul>
        {TEAM.map(({ id, name, does }) => (
          <li key={id}>
            <Figure who={id} />
            <b>{name}</b>
            <span>{does}</span>
          </li>
        ))}
      </ul>
      <p id="team-line">Your team. They start when you do.</p>
    </section>
  );
}
