# Night Shift Clerk

**A small crew of AI agents that does the boring repo-hygiene shift overnight, so you wake up to a checked repo and an honest morning report.**

Built for the [WeMakeDevs Night Shift hackathon](https://www.wemakedevs.org/hackathons/nightshift) (Sonar × Future AGI): run on **Omega** (Future AGI's agent framework), with **SonarQube Cloud** checking the code on every push, and **Tirion** (Sonar's coding agent) building in the repo — the `status` command below was written by Tirion headlessly (`tirion --prompt`, GitHub Copilot Free as its model route), including a follow-up session where it fixed its own event-name mismatch against a real shift log. The full session transcript is in [`docs/tirion-sessions/`](docs/tirion-sessions/). Tirion is also the crew's Fixer: at shift end the top safe finding is handed to it headlessly (see below).

## The chore

Every repo accumulates the same overnight chores nobody volunteers for:

- **Docs drift** — the README tells users to run `npm run build`, but that script was renamed months ago; links point at files that no longer exist.
- **Dependency watch** — a package quietly falls a major version behind the registry.
- **TODO census** — `FIXME: retries are unbounded` sits in the code, ageing.

Night Shift Clerk works that shift unattended. It never merges anything, never pushes, and never invents a finding: every item in the morning report was measured by a deterministic scanner, and the report says plainly what failed.

## The crew

One cycle is one checkpointed **Omega** workflow run:

| Role | Who | Job |
|---|---|---|
| Scout | Omega tool step | Measures docs drift, dependency staleness (npm registry), TODO/FIXME census, oversized files |
| Analyst | Omega agent (`tools: []`) | Ranks the measured findings and says what a human should fix first — it can only reason over what Scout measured |
| Recorder | Omega tool step | Writes the cycle record to disk |
| Fixer | **Tirion**, headless (`tirion --prompt`) | At shift end, the top safe finding is handed to Tirion; its change stays in the working tree for review, and still has to pass SonarQube's quality gate |
| Reporter | deterministic | Writes the morning report: findings, the analyst's note, the Tirion hand-off outcome, and the honest bits |

Omega checkpoints after every superstep, and each checkpoint is written to disk (temp file + rename) before the next step runs. **Pull the plug mid-cycle and restart: the crew resumes from the last checkpoint and does not repeat finished steps.** The shift clock is anchored to the first start, so a restart does not reset the six hours.

## Run it

Requires Node.js 22.18+.

```bash
npm install
npm test          # offline test suite (echo model backend)
npm run once      # one cycle against the bundled sample/ target
npm run shift     # the full 6-hour unattended shift against sample/
node bin/night-clerk.mjs status --run-id <id>   # how is a shift going? (written by Tirion)
```

Point it at your own repo:

```bash
node bin/night-clerk.mjs run --target /path/to/your/repo --hours 6 --interval-min 20 --run-id tonight
```

Re-running with the same `--run-id` resumes the same shift. That is the pull-the-plug test:

```bash
node bin/night-clerk.mjs run --target sample --hours 6 --run-id tonight   # kill it mid-cycle (Ctrl-C / kill -9)
node bin/night-clerk.mjs run --target sample --hours 6 --run-id tonight   # watch runs/tonight/shift-log.jsonl say cycle_resumed_from_checkpoint
```

## Model route (no spend, honest fallbacks)

The Analyst's model is chosen in this order, and the chosen route is written into every run log:

1. `GROQ_API_KEY` set → Groq free tier (`openai/gpt-oss-120b` by default; override with `NIGHTCLERK_GROQ_MODEL`).
2. `NIGHTCLERK_MODEL=echo` → Omega's built-in echo backend (offline; used by the tests).
3. Otherwise → Pollinations' keyless anonymous tier through a small BYO Omega provider adapter (`src/model.mjs`). It paces replies per network, so the adapter waits out the pacing window; if the model never answers, the cycle still completes on deterministic severity ranking and the log/report say so.

See `.env.example`.

## What a shift leaves behind

```
runs/<run-id>/
  shift.json            shift anchor (start time, duration, interval)
  shift-log.jsonl       timestamped log: cycles, checkpoints, heartbeats, hand-off
  cycle-001/
    checkpoint.json     last Omega checkpoint (the resume point)
    record.json         findings + analyst note for the cycle
  tirion-brief.md       the exact brief handed (or queued) for Tirion
  tirion-transcript.jsonl   Tirion's headless transcript, when it ran
  morning-report.md     the handover a human reads with coffee
  summary.json          machine-readable shift summary
```

## Safety rules the crew lives by

- **Measure, never imagine.** Findings come from scanners; the analyst agent has no tools and cannot invent files or numbers.
- **Never merge, never push.** Tirion's fix stays in the working tree; SonarQube's quality gate and a human decide.
- **Honest failure.** A model that does not answer, a registry that is unreachable, a Tirion that is not configured — each is recorded as what it is, with the next step named. A queued brief is never reported as a fix.

## Licence

AGPL-3.0-or-later. See [LICENSE](LICENSE).
