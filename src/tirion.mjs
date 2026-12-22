/**
 * The Tirion hand-off: the crew's one bridge from "found it" to "fixed it".
 *
 * When Tirion (Sonar's coding agent) is installed and has a model provider
 * configured, the top safe finding is handed to it headlessly
 * (`tirion --prompt ...`) inside the target repo, and its transcript is
 * saved as evidence. When Tirion is not configured, the crew writes the
 * exact fix brief it *would* have sent, so the morning human can run one
 * command instead of reconstructing context. Either way the outcome is
 * recorded honestly — a queued brief is never reported as a fix.
 *
 * The crew never merges. Tirion's change still has to pass SonarQube's
 * quality gate and a human review.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export function tirionBrief(finding) {
  return [
    "You are fixing one finding from an overnight repo-hygiene crew. Make the smallest correct change, run the tests, and stop.",
    "",
    `Finding (${finding.severity}, ${finding.kind}): ${finding.title}`,
    `Evidence: ${finding.evidence}`,
    "",
    "Rules: do not change behaviour beyond this finding; do not commit; leave the working tree with your change and summarise it in one paragraph."
  ].join("\n");
}

export function probeTirion(bin = process.env.TIRION_BIN ?? "tirion") {
  const version = spawnSync(bin, ["--version"], { encoding: "utf8", timeout: 20_000 });
  if (version.error || version.status !== 0) return { installed: false, configured: false, detail: "tirion binary not found" };
  const providers = spawnSync(bin, ["providers", "list"], { encoding: "utf8", timeout: 20_000 });
  const configured = /\+ ok|configured(?!.*not)/.test(providers.stdout ?? "") &&
    (providers.stdout ?? "").split("\n").some((line) => /\+ ok/.test(line) && !/ollama|lmstudio|llamacpp|omlx|vllm/.test(line));
  return {
    installed: true,
    configured,
    version: (version.stdout ?? "").trim(),
    detail: configured ? "a model provider is configured" : "installed, but no model provider is configured yet"
  };
}

/**
 * Hand the top safe finding to Tirion, or queue the brief.
 * Returns a record the morning report can quote verbatim.
 */
export function handOffToTirion({ finding, targetDir, runDir, bin = process.env.TIRION_BIN ?? "tirion", timeoutMs = 600_000 }) {
  mkdirSync(runDir, { recursive: true });
  const brief = tirionBrief(finding);
  const briefPath = join(runDir, "tirion-brief.md");
  writeFileSync(briefPath, `${brief}\n`);
  const probe = probeTirion(bin);
  if (!probe.installed || !probe.configured) {
    return {
      status: "queued",
      briefPath,
      summary:
        `Tirion is ${probe.detail}, so the top safe finding ("${finding.title}") was written up as a ready-to-run brief ` +
        `(${briefPath}) instead of being fixed overnight. One command in the morning: \`tirion --prompt "$(cat ${briefPath})"\`.`
    };
  }
  const startedAt = new Date().toISOString();
  const run = spawnSync(bin, ["--prompt", brief, "--format", "jsonl"], {
    cwd: targetDir,
    encoding: "utf8",
    timeout: timeoutMs,
    maxBuffer: 32 * 1024 * 1024
  });
  const transcriptPath = join(runDir, "tirion-transcript.jsonl");
  writeFileSync(transcriptPath, `${run.stdout ?? ""}\n--- stderr ---\n${run.stderr ?? ""}`);
  const ok = run.status === 0;
  return {
    status: ok ? "ran" : "failed",
    briefPath,
    transcriptPath,
    startedAt,
    finishedAt: new Date().toISOString(),
    summary: ok
      ? `Tirion (${probe.version}) ran headlessly on "${finding.title}" and left its change in the working tree for review; transcript saved to ${transcriptPath}. Nothing was committed or merged.`
      : `Tirion (${probe.version}) was handed "${finding.title}" but exited with status ${run.status}; transcript saved to ${transcriptPath}. The brief remains ready to re-run.`
  };
}

export function tirionInstalled(bin = process.env.TIRION_BIN ?? "tirion") {
  return existsSync(bin) || spawnSync(bin, ["--version"], { timeout: 10_000 }).status === 0;
}
