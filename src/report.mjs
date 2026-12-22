/**
 * The morning report: what the crew did while nobody watched, in plain
 * language, honest about what failed. This is the artefact a human reads
 * with their first coffee; the JSONL log is the evidence underneath it.
 */

export function morningReport({ runId, startedAt, endedAt, modelLabel, cycles, tirion }) {
  const allFindings = cycles.flatMap((c) => c.findings ?? []);
  const byKind = new Map();
  for (const f of allFindings) byKind.set(f.kind, (byKind.get(f.kind) ?? 0) + 1);
  const latest = cycles.at(-1);
  const actionable = (latest?.findings ?? []).filter((f) => f.severity !== "info");
  const lines = [];
  lines.push(`# Morning report — night shift ${runId}`);
  lines.push("");
  lines.push(`Clocked in ${startedAt}, clocked out ${endedAt}. ${cycles.length} cycle(s) completed unattended.`);
  lines.push(`Analyst model: ${modelLabel}.`);
  lines.push("");
  lines.push("## What I found");
  if (actionable.length === 0) {
    lines.push("Nothing actionable in the last cycle. The repo is behaving itself; I mostly watched it not break.");
  } else {
    for (const f of actionable) lines.push(`- **[${f.severity}]** ${f.title}`);
  }
  lines.push("");
  lines.push("## Analyst's note");
  const note = latest?.analystNote?.trim() ?? "";
  lines.push(
    note.startsWith("Echo:")
      ? "(Echo backend ran this shift, so there is no analyst prose — deterministic severity ranking above stands.)"
      : note || "(no analyst note this run — see the log for why)"
  );
  lines.push("");
  lines.push("## Tirion hand-off");
  lines.push(tirion?.summary ?? "No fix was handed to Tirion this run.");
  lines.push("");
  lines.push("## Honest bits");
  const failures = cycles.filter((c) => c.status !== "succeeded");
  lines.push(
    failures.length === 0
      ? "- Every cycle finished cleanly. No restarts were needed."
      : `- ${failures.length} cycle(s) did not finish cleanly: ${failures.map((c) => `#${c.cycle} (${c.status})`).join(", ")}.`
  );
  lines.push("- Nothing was merged, pushed, or changed in the target repo by the crew. Fixes are proposals until a human (or SonarQube's gate) says otherwise.");
  lines.push(`- Finding counts across the night: ${[...byKind.entries()].map(([k, v]) => `${k}=${v}`).join(", ") || "none"}.`);
  lines.push("");
  return lines.join("\n");
}
