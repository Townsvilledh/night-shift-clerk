# Demo video script (≤3 minutes)

Record the terminal full-screen, 1080p if possible. No face needed. Narrate or caption each beat.

**0:00–0:20 — The chore.** Show `sample/README.md` promising `npm run build` and `sample/package.json` having no such script. Caption: "Docs drift, stale deps, ageing FIXMEs. Boring, nightly, nobody's job. So I gave it to a crew."

**0:20–0:50 — Tirion builds.** Show Tirion CLI session (`tirion --prompt ...`) working in the repo — the build/fix session transcript from `docs/tirion-sessions/`. Caption: "Built with Tirion, Sonar's coding agent."

**0:50–1:30 — The crew on Omega.** Run `npm run once` (or show the shift log tailing). Point at the cycle: Scout measures 5 findings, Analyst ranks them, Recorder writes the record. Show `runs/<id>/shift-log.jsonl` checkpoints. Caption: "Omega agents: Scout measures, Analyst ranks, Recorder writes. Checkpoint after every step."

**1:30–2:15 — Pull the plug.** Start a shift with `NIGHTCLERK_STEP_DELAY_MS=20000`, kill -9 it mid-cycle, restart the same command. Show the log line `cycle_resumed_from_checkpoint` with `completed: [input, scout, analyst]`, `next: [recorder]` — finished work not repeated. Caption: "Killed mid-job. Resumed from the Omega checkpoint. Nothing redone."

**2:15–2:45 — Morning report + SonarQube.** Show `morning-report.md` and the SonarQube Cloud project page with the quality gate passing. Caption: "Wake up to a report that's honest about what failed — and a gate that's green."

**2:45–3:00 — Close.** Repo URL on screen. "Night Shift Clerk. It works the shift so you don't have to."
