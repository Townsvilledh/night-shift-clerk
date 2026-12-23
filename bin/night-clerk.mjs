#!/usr/bin/env node
/**
 * Night Clerk CLI.
 *
 *   node bin/night-clerk.mjs run   --target <dir> --hours 6 --interval-min 20 [--run-id <id>]
 *   node bin/night-clerk.mjs once  --target <dir>     one cycle, for a smoke test
 *
 * `run` is restart-safe: re-running with the same --run-id resumes the same
 * shift (the clock is anchored to the first start, finished cycles are
 * skipped, a half-finished cycle resumes from its Omega checkpoint).
 * That is the pull-the-plug test: kill it mid-cycle, start it again, watch
 * the log say "cycle_resumed_from_checkpoint".
 */
import { resolve } from "node:path";
import { runCycle, runShift } from "../src/crew.mjs";
import { chooseModel } from "../src/model.mjs";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

function arg(name, fallback) {
  const index = process.argv.indexOf(`--${name}`);
  return index === -1 ? fallback : process.argv[index + 1];
}

const command = process.argv[2] ?? "run";
const target = resolve(arg("target", "."));
const runsRoot = resolve(arg("runs", "runs"));

import { existsSync, readFileSync } from "node:fs";
import { summariseShiftLog } from "../src/status.mjs";

function printStatusSummary({ startedAt, deadline, lastHeartbeat, cyclesFinished, lastEvent }, runDir) {
  const now = new Date();
  let started = startedAt ? new Date(startedAt) : undefined;
  let dl = deadline ? new Date(deadline) : undefined;
  const elapsed = started ? ((now - started)/1000/60).toFixed(1) : undefined;
  const finished = existsSync(join(runDir, "summary.json"));
  console.log((`\nNight Shift Status for ${runDir}`));
  if (!startedAt) {
    console.log("Not started or log missing.");
    return;
  }
  console.log(`  Started:   ${startedAt}`);
  if (deadline) console.log(`  Deadline:  ${deadline}`);
  if (elapsed) console.log(`  Elapsed min: ${elapsed}`);
  if (cyclesFinished !== undefined) console.log(`  Cycles finished: ${cyclesFinished}`);
  if (lastHeartbeat) console.log(`  Last heartbeat: ${lastHeartbeat}`);
  if (lastEvent) console.log(`  Last event: ${lastEvent}`);
  console.log(`  Summary exists: ${finished ? "yes" : "no"}`);
}

if (command === "status") {
  const runId = arg("run-id", undefined);
  if (!runId) {
    console.error("status requires --run-id <id>");
    process.exit(1);
  }
  const runDir = join(runsRoot, runId);
  let lines = [];
  try {
    lines = readFileSync(join(runDir, "shift-log.jsonl"), "utf8").split(/\r?\n/);
  } catch (e) {
    // missing or unreadable log: empty
  }
  printStatusSummary(summariseShiftLog(lines), runDir);
  process.exit(0);
}

if (command === "once") {
  const runDir = join(runsRoot, `smoke-${new Date().toISOString().replace(/[:.]/g, "-")}`);
  mkdirSync(runDir, { recursive: true });
  const model = chooseModel();
  console.log(`model: ${model.label}`);
  const record = await runCycle({ runDir, target, cycle: 1, model, records: [] });
  console.log(JSON.stringify(record, null, 2));
  console.log(`log: ${join(runDir, "shift-log.jsonl")}`);
} else if (command === "run") {
  const hours = Number(arg("hours", "6"));
  const intervalMin = Number(arg("interval-min", "20"));
  const runId = arg("run-id", undefined);
  const result = await runShift({
    target,
    runsRoot,
    durationMs: hours * 60 * 60 * 1000,
    intervalMs: intervalMin * 60 * 1000,
    ...(runId ? { runId } : {})
  });
  console.log(`shift finished: ${result.records.length} cycle(s), report at ${join(result.runDir, "morning-report.md")}`);
} else {
  console.error(`unknown command "${command}" — use "run" or "once"`);
  process.exit(1);
}
