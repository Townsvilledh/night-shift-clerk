import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { runCycle } from "../src/crew.mjs";
import { chooseModel } from "../src/model.mjs";
import { morningReport } from "../src/report.mjs";
import { tirionBrief } from "../src/tirion.mjs";

test("model route prefers Groq, then echo, then keyless", () => {
  assert.equal(chooseModel({ GROQ_API_KEY: "x" }).id, "groq");
  assert.equal(chooseModel({ NIGHTCLERK_MODEL: "echo" }).id, "echo");
  assert.equal(chooseModel({}).id, "pollinations");
});

test("a full Omega cycle runs offline on the echo backend and records findings", async () => {
  const root = mkdtempSync(join(tmpdir(), "night-clerk-target-"));
  writeFileSync(join(root, "package.json"), JSON.stringify({ name: "x", scripts: { start: "node a.mjs" } }));
  writeFileSync(join(root, "README.md"), "Run `npm run start` and `npm run ship`.\n");
  const runDir = mkdtempSync(join(tmpdir(), "night-clerk-run-"));
  const records = [];
  const record = await runCycle({
    runDir,
    target: root,
    cycle: 1,
    model: chooseModel({ NIGHTCLERK_MODEL: "echo" }),
    records
  });
  assert.equal(record.status, "succeeded");
  assert.ok(record.findings.some((f) => f.title.includes("npm run ship")));
  assert.ok(existsSync(join(runDir, "cycle-001", "checkpoint.json")));
  assert.ok(existsSync(join(runDir, "cycle-001", "record.json")));
  const log = readFileSync(join(runDir, "shift-log.jsonl"), "utf8");
  assert.match(log, /cycle_finished/);
  assert.match(log, /checkpoint/);
});

test("morning report is honest about failures and merges", () => {
  const report = morningReport({
    runId: "test",
    startedAt: "2026-12-22T22:00:00Z",
    endedAt: "2026-12-23T04:00:00Z",
    modelLabel: "echo",
    cycles: [
      { cycle: 1, status: "failed", findings: [], analystNote: "" },
      {
        cycle: 2,
        status: "succeeded",
        findings: [{ kind: "docs-drift", severity: "high", title: "README lies", evidence: "x", safeFix: "docs" }],
        analystNote: "Fix the README first."
      }
    ],
    tirion: { summary: "Brief queued." }
  });
  assert.match(report, /README lies/);
  assert.match(report, /did not finish cleanly/);
  assert.match(report, /Nothing was merged/);
});

test("tirion brief names the finding and forbids committing", () => {
  const brief = tirionBrief({ severity: "high", kind: "docs-drift", title: "README lies", evidence: "README.md" });
  assert.match(brief, /README lies/);
  assert.match(brief, /do not commit/);
});
