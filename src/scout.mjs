/**
 * Scout: the deterministic eyes of the crew.
 *
 * Every finding here is measured, never imagined: docs drift (README promises
 * vs package.json reality, broken relative links), dependency watch (pinned
 * ranges vs the npm registry's latest), and a TODO/FIXME census. The LLM
 * agents downstream rank and explain these findings; they never invent them.
 */
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

const SKIP_DIRS = new Set(["node_modules", ".git", "runs", "coverage", "dist"]);
const TEXT_EXT = /\.(mjs|cjs|js|ts|tsx|jsx|md|json|yml|yaml|toml)$/;

export function listFiles(root, dir = root, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) listFiles(root, join(dir, entry.name), out);
    } else if (TEXT_EXT.test(entry.name)) {
      out.push(relative(root, join(dir, entry.name)));
    }
  }
  return out.sort((a, b) => a.localeCompare(b));
}

function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
}

/** README commands like `npm run build` that package.json cannot honour, and vice versa. */
export function docsDrift(root) {
  const findings = [];
  const pkg = readJson(join(root, "package.json"));
  const readmePath = join(root, "README.md");
  if (!pkg || !existsSync(readmePath)) return findings;
  const readme = readFileSync(readmePath, "utf8");
  const scripts = new Set(Object.keys(pkg.scripts ?? {}));
  const documented = new Set();
  for (const match of readme.matchAll(/npm run ([a-z0-9:_-]+)/gi)) documented.add(match[1]);
  for (const name of documented) {
    if (!scripts.has(name)) {
      findings.push({
        kind: "docs-drift",
        severity: "high",
        title: `README tells users to run \`npm run ${name}\`, but package.json has no "${name}" script`,
        evidence: "README.md vs package.json scripts",
        safeFix: "docs"
      });
    }
  }
  for (const name of scripts) {
    if (!documented.has(name) && !["test"].includes(name)) {
      findings.push({
        kind: "docs-drift",
        severity: "low",
        title: `package.json script "${name}" is never mentioned in the README`,
        evidence: "package.json scripts vs README.md",
        safeFix: "docs"
      });
    }
  }
  // Broken relative links in markdown files.
  for (const file of listFiles(root).filter((f) => f.endsWith(".md"))) {
    const text = readFileSync(join(root, file), "utf8");
    for (const match of text.matchAll(/\]\(([^)\s]+)\)/g)) {
      const target = match[1];
      if (/^(https?:|mailto:|#)/.test(target)) continue;
      const clean = target.split("#")[0];
      if (clean && !existsSync(resolve(dirname(join(root, file)), clean))) {
        findings.push({
          kind: "docs-drift",
          severity: "medium",
          title: `${file} links to ${target}, which does not exist`,
          evidence: `${file}: [link](${target})`,
          safeFix: "docs"
        });
      }
    }
  }
  return findings;
}

/** Pinned dependency ranges vs the registry's latest version. Offline-safe. */
export async function dependencyWatch(root, fetchFn = fetch) {
  const findings = [];
  const pkg = readJson(join(root, "package.json"));
  if (!pkg) return findings;
  const deps = { ...(pkg.dependencies ?? {}), ...(pkg.devDependencies ?? {}) };
  for (const [name, range] of Object.entries(deps)) {
    try {
      const res = await fetchFn(`https://registry.npmjs.org/${encodeURIComponent(name)}/latest`, {
        signal: AbortSignal.timeout(15_000)
      });
      if (!res.ok) throw new Error(`registry ${res.status}`);
      const latest = (await res.json()).version;
      const pinnedMajor = Number(String(range).replace(/^[^\d]*/, "").split(".")[0]);
      const latestMajor = Number(String(latest).split(".")[0]);
      if (Number.isFinite(pinnedMajor) && latestMajor > pinnedMajor) {
        findings.push({
          kind: "dependency",
          severity: "medium",
          title: `${name} is pinned to ${range} but the registry latest is ${latest} (a major behind)`,
          evidence: `package.json ${name}@${range} vs registry latest ${latest}`,
          safeFix: null
        });
      } else {
        findings.push({
          kind: "dependency-ok",
          severity: "info",
          title: `${name}@${range} is on the current major (latest ${latest})`,
          evidence: `registry latest ${latest}`,
          safeFix: null
        });
      }
    } catch (error) {
      findings.push({
        kind: "dependency-unchecked",
        severity: "low",
        title: `Could not check ${name} against the registry (${error.message}); will retry next cycle`,
        evidence: "npm registry unreachable this cycle",
        safeFix: null
      });
    }
  }
  return findings;
}

/** TODO/FIXME/HACK census with locations. */
export function todoCensus(root) {
  const findings = [];
  for (const file of listFiles(root).filter((f) => /\.(mjs|cjs|js|ts|tsx|jsx)$/.test(f))) {
    const lines = readFileSync(join(root, file), "utf8").split("\n");
    lines.forEach((line, index) => {
      const match = line.match(/\b(TODO|FIXME|HACK|XXX)\b[:\s]*(.*)/);
      if (match) {
        findings.push({
          kind: "todo",
          severity: match[1] === "FIXME" ? "medium" : "low",
          title: `${match[1]} in ${file}:${index + 1} — ${match[2].trim() || "(no detail)"}`,
          evidence: `${file}:${index + 1}`,
          safeFix: null
        });
      }
    });
  }
  return findings;
}

/** Files big enough that a reviewer will skim instead of read. */
export function bigFiles(root, limitBytes = 40_000) {
  const findings = [];
  for (const file of listFiles(root)) {
    const size = statSync(join(root, file)).size;
    if (size > limitBytes) {
      findings.push({
        kind: "big-file",
        severity: "low",
        title: `${file} is ${Math.round(size / 1024)} KiB — big enough that reviewers skim it`,
        evidence: `${file} ${size} bytes`,
        safeFix: null
      });
    }
  }
  return findings;
}

const SEVERITY_RANK = { high: 0, medium: 1, low: 2, info: 3 };

export function rankFindings(findings) {
  return [...findings].sort(
    (a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] || a.title.localeCompare(b.title)
  );
}

/** One full scout pass over a target directory. */
export async function scanTarget(root, { fetchFn = fetch } = {}) {
  const startedAt = new Date().toISOString();
  const findings = rankFindings([
    ...docsDrift(root),
    ...(await dependencyWatch(root, fetchFn)),
    ...todoCensus(root),
    ...bigFiles(root)
  ]);
  return { target: root, startedAt, finishedAt: new Date().toISOString(), findings };
}
