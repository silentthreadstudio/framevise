# framevise loop commands

Every command takes `--json`, which prints one JSON object on stdout and nothing else, and `--film <dir>`.
Without `--film`, the CLI finds `film.json` by walking up from the working directory.

## Exit codes

| Code | Meaning                  | What to do                                                          |
| ---- | ------------------------ | ------------------------------------------------------------------- |
| 0    | ok                       | Read the JSON and continue.                                         |
| 2    | usage                    | The command or its arguments are wrong. Fix the call.               |
| 3    | refused: out of order    | Do what the `hint` says.                                            |
| 4    | validation misses        | Fix each miss, then submit again.                                   |
| 5    | engine unavailable       | Run the command again. The CLI starts the engine when none answers. |
| 6    | budget or memory refusal | Wait for running jobs, then try again.                              |

## Commands

- `{{profile.cli.name}} next --json`: the next step, as
  `{step, stage, agent, skill, refs[], inputs, expects, allowedJobs[], parallel?}`.
- `{{profile.cli.name}} submit <step> --json`: checks the step's outputs. Returns `ok`, a list of misses, or the
  gate to open next.
- `{{profile.cli.name}} gate open <stage> --json`: opens the gate and returns at once:
  `{gate_id, url, status: "pending"}`.
- `{{profile.cli.name}} gate wait <gate_id> --json`: waits at most 45 seconds. Returns
  `{status: "pending", polled_at}` or `{status: "decided", decision, notes[]}`.
- `{{profile.cli.name}} gate decide <gate_id> …`: the owner's command for deciding in the terminal. Never run it
  for the owner.
- `{{profile.cli.name}} status --json`: the stage, open gates, jobs, notes, and what is waiting on the owner.

## A refusal

```json
{
  "error": "out_of_order",
  "expected": { "gate": "styleframes", "status": "pending" },
  "hint": "run framevise gate wait g42"
}
```
