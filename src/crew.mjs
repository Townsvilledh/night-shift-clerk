/**
 * The crew, as an Omega workflow.
 *
 * One cycle is one checkpointed Omega workflow run:
 *   input -> Scout (tool: measured findings) -> Analyst (agent: ranks and
 *   explains, tools: [] so it can only talk about what Scout measured)
 *   -> Recorder (tool: writes the cycle record) -> output
 *
 * Omega checkpoints after every superstep; the checkpoint saver below puts
 * each checkpoint on disk (temp file + rename) before the next step runs.
 * Kill the process mid-cycle — pull the plug — and the supervisor resumes
 * from the last checkpoint: finished steps are not repeated.
 *
 * The supervisor runs cycles on an interval until the shift ends, writes a
 * timestamped JSONL log of everything, and at the end hands the top safe
 * finding to Tirion and writes the morning report.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  AgentWorkflowRunner,
  OmegaRuntime,
  ProviderRegistry,
  ToolRegistry,
  agentStep,
  defineWorkflow,
  inputStep,
  outputStep,
  tool,
  toolStep
} from "@future-agi/omega-core";
import { chooseModel } from "./model.mjs";
import { scanTarget } from "./scout.mjs";
import { morningReport } from "./report.mjs";
import { handOffToTirion } from "./tirion.mjs";

export function logLine(runDir, entry) {
  appendFileSync(join(runDir, "shift-log.jsonl"), `${JSON.stringify({ at: new Date().toISOString(), ...entry })}\n`);
}

export function analystSpec(model) {
  return {
    id: "analyst",
    name: "Analyst",
    instructions:
      "You are the analyst on an overnight repo-hygiene crew. You are given measured findings from the Scout. " +
      "In at most 120 words: name the one finding a human should fix first and why, and say plainly if the rest can wait. " +
      "Never invent findings, files, or numbers that are not in the list you were given.",
    model: model.id,
    tools: [] // no tools: the analyst can only reason over what Scout measured
  };
}

export function cycleWorkflow(model) {
  return defineWorkflow({
    id: "night-clerk-cycle",
    name: "Night Clerk cycle",
    steps: [
      inputStep(),
      toolStep("scout", "scout_scan", {
        label: "Scout scans the target repo",
        arguments: { target: "{{input.target}}", cycle: "{{input.cycle}}" },
        retry: { maxAttempts: 3, backoffMs: 1_000 }
      }),
      agentStep("analyst", analystSpec(model), {
        label: "Analyst ranks the findings",
        input:
          "Cycle {{input.cycle}} of the night shift. Scout measured these findings:\n{{nodes.scout.content.summaryText}}\n" +
          "Which one should a human fix first, and what can wait until later in the week?",
        retry: { maxAttempts: 2, backoffMs: 30_000, maxIntervalMs: 30_000 },
        onError: () => ({
          update: {
            content:
              "(Analyst model did not answer this cycle after retries; deterministic severity ranking stands. " +
              "Fix the highest-severity finding first.)"
          }
        })
      }),
      toolStep("recorder", "record_cycle", {
        label: "Recorder writes the cycle record",
        arguments: {
          cycle: "{{input.cycle}}",
          findingsJson: "{{nodes.scout.content.findingsJson}}",
          analystNote: "{{nodes.analyst.content}}"
        }
      }),
      outputStep("final", { inputFrom: "nodes.recorder.content" })
    ]
  }).workflow;
}

function checkpointSaver(cycleDir, runDir, cycle) {
  return (event) => {
    if (event.kind !== "workflow.checkpointed") return;
    const file = join(cycleDir, "checkpoint.json");
    writeFileSync(`${file}.tmp`, JSON.stringify({ workflowRunId: event.workflowRunId, checkpoint: event.checkpoint }));
    renameSync(`${file}.tmp`, file);
    logLine(runDir, {
      event: "checkpoint",
      cycle,
      phase: event.checkpoint.phase,
      superstep: event.checkpoint.superstep,
      completed: event.checkpoint.completedNodeIds,
      next: event.checkpoint.nextNodeIds
    });
  };
}

/** Demo/testing hook: NIGHTCLERK_STEP_DELAY_MS slows tool steps so a human can pull the plug mid-cycle. */
async function stepDelay() {
  const ms = Number(process.env.NIGHTCLERK_STEP_DELAY_MS ?? 0);
  if (ms > 0) await new Promise((resolveSleep) => setTimeout(resolveSleep, ms));
}

function createRunner({ runDir, cycleDir, cycle, model, records }) {
  const tools = new ToolRegistry();
  tools.register(
    tool({
      name: "scout_scan",
      description: "Scan the target repo for docs drift, dependency staleness, TODOs and oversized files.",
      inputSchema: { target: "string", cycle: "number" },
      execute: async ({ target }) => {
        await stepDelay();
        const scan = await scanTarget(target);
        const summaryText =
          scan.findings.length === 0
            ? "(no findings)"
            : scan.findings.map((f) => `- [${f.severity}] (${f.kind}) ${f.title}`).join("\n");
        logLine(runDir, { event: "scout_scan", cycle, findings: scan.findings.length, startedAt: scan.startedAt });
        return { summaryText, findingsJson: JSON.stringify(scan.findings), count: scan.findings.length };
      }
    })
  );
  tools.register(
    tool({
      name: "record_cycle",
      description: "Write the cycle record to disk.",
      inputSchema: { cycle: "number", findingsJson: "string", analystNote: "string" },
      execute: async ({ findingsJson, analystNote }) => {
        await stepDelay();
        const record = {
          cycle,
          finishedAt: new Date().toISOString(),
          findings: JSON.parse(findingsJson),
          analystNote: typeof analystNote === "string" ? analystNote : JSON.stringify(analystNote)
        };
        writeFileSync(join(cycleDir, "record.json"), `${JSON.stringify(record, null, 2)}\n`);
        records.push(record);
        logLine(runDir, { event: "cycle_recorded", cycle, findings: record.findings.length });
        return { cycle, recorded: true };
      }
    })
  );
  const runtime = new OmegaRuntime({ tools, providers: new ProviderRegistry().register(model.provider) });
  return new AgentWorkflowRunner({
    runtime,
    agents: [analystSpec(model)],
    onEvent: checkpointSaver(cycleDir, runDir, cycle)
  });
}

/** Run (or resume) one cycle. Returns the cycle record. */
export async function runCycle({ runDir, target, cycle, model, records }) {
  const cycleDir = join(runDir, `cycle-${String(cycle).padStart(3, "0")}`);
  mkdirSync(cycleDir, { recursive: true });
  const checkpointFile = join(cycleDir, "checkpoint.json");
  const runner = createRunner({ runDir, cycleDir, cycle, model, records });
  let result;
  if (existsSync(checkpointFile)) {
    const saved = JSON.parse(readFileSync(checkpointFile, "utf8"));
    if (saved.checkpoint.phase !== "completed") {
      logLine(runDir, {
        event: "cycle_resumed_from_checkpoint",
        cycle,
        completed: saved.checkpoint.completedNodeIds,
        next: saved.checkpoint.nextNodeIds
      });
      result = await runner.resume(cycleWorkflow(model), { input: saved.checkpoint.state.input }, { checkpoint: saved.checkpoint });
    }
  }
  if (!result) {
    logLine(runDir, { event: "cycle_started", cycle, target });
    result = await runner.run(cycleWorkflow(model), { input: { target, cycle } });
  }
  logLine(runDir, { event: "cycle_finished", cycle, status: result.status });
  const recordFile = join(cycleDir, "record.json");
  if (existsSync(recordFile)) {
    const record = JSON.parse(readFileSync(recordFile, "utf8"));
    if (!records.some((r) => r.cycle === cycle)) records.push(record);
    return { ...record, status: result.status };
  }
  return { cycle, status: result.status, findings: [], analystNote: "" };
}

const sleep = (ms) => new Promise((resolveSleep) => setTimeout(resolveSleep, ms));

/**
 * The whole shift: cycles on an interval until `durationMs` has elapsed,
 * then the Tirion hand-off and the morning report. Safe to restart: cycles
 * already recorded are skipped, a half-finished cycle resumes from its
 * Omega checkpoint, and the shift clock is anchored to the first start
 * recorded in shift.json (so a restart does not reset the 6 hours).
 */
export async function runShift({
  target,
  runsRoot,
  durationMs = 6 * 60 * 60 * 1000,
  intervalMs = 20 * 60 * 1000,
  runId = new Date().toISOString().replace(/[:.]/g, "-"),
  env = process.env
}) {
  const runDir = join(runsRoot, runId);
  mkdirSync(runDir, { recursive: true });
  const shiftFile = join(runDir, "shift.json");
  let shift;
  if (existsSync(shiftFile)) {
    shift = JSON.parse(readFileSync(shiftFile, "utf8"));
  } else {
    shift = { runId, target, startedAt: new Date().toISOString(), durationMs, intervalMs };
    writeFileSync(shiftFile, `${JSON.stringify(shift, null, 2)}\n`);
  }
  const model = chooseModel(env);
  const records = [];
  const deadline = Date.parse(shift.startedAt) + durationMs;
  logLine(runDir, {
    event: "shift_started_or_resumed",
    runId,
    target,
    model: model.label,
    startedAt: shift.startedAt,
    deadline: new Date(deadline).toISOString(),
    intervalMs
  });

  let cycle = 1;
  while (Date.now() < deadline) {
    const cycleDir = join(runDir, `cycle-${String(cycle).padStart(3, "0")}`);
    if (existsSync(join(cycleDir, "record.json"))) {
      const record = JSON.parse(readFileSync(join(cycleDir, "record.json"), "utf8"));
      records.push({ ...record, status: "succeeded" });
      logLine(runDir, { event: "cycle_already_recorded_skipped", cycle });
    } else {
      const record = await runCycle({ runDir, target, cycle, model, records });
      const existing = records.findIndex((r) => r.cycle === cycle);
      if (existing === -1) records.push(record);
      else records[existing] = record;
    }
    cycle += 1;
    const remaining = deadline - Date.now();
    if (remaining <= 0) break;
    const wait = Math.min(intervalMs, remaining);
    logLine(runDir, { event: "sleeping_until_next_cycle", waitMs: wait, nextCycle: cycle });
    // Heartbeat in slices so the log proves liveness even if a cycle is quiet.
    let waited = 0;
    while (waited < wait) {
      const slice = Math.min(60_000, wait - waited);
      await sleep(slice);
      waited += slice;
      logLine(runDir, { event: "heartbeat", elapsedMs: Date.now() - Date.parse(shift.startedAt) });
    }
  }

  const endedAt = new Date().toISOString();
  const latest = records.at(-1);
  const topSafe = latest?.findings.find((f) => f.safeFix && f.severity !== "info");
  let tirion = null;
  if (topSafe) {
    logLine(runDir, { event: "tirion_handoff_started", finding: topSafe.title });
    tirion = handOffToTirion({ finding: topSafe, targetDir: target, runDir });
    logLine(runDir, { event: "tirion_handoff_finished", status: tirion.status, summary: tirion.summary });
  } else {
    logLine(runDir, { event: "tirion_handoff_skipped", reason: "no safe-fix finding in the last cycle" });
  }

  const report = morningReport({
    runId,
    startedAt: shift.startedAt,
    endedAt,
    modelLabel: model.label,
    cycles: records,
    tirion
  });
  writeFileSync(join(runDir, "morning-report.md"), report);
  writeFileSync(
    join(runDir, "summary.json"),
    `${JSON.stringify({ runId, startedAt: shift.startedAt, endedAt, model: model.label, cycles: records.length, tirion }, null, 2)}\n`
  );
  logLine(runDir, { event: "shift_finished", runId, cycles: records.length, endedAt });
  return { runDir, runId, records, tirion, report };
}
