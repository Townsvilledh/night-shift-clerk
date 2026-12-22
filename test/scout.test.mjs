import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { dependencyWatch, docsDrift, rankFindings, todoCensus } from "../src/scout.mjs";

function fixture() {
  const root = mkdtempSync(join(tmpdir(), "night-clerk-"));
  writeFileSync(
    join(root, "package.json"),
    JSON.stringify({ name: "x", scripts: { start: "node a.mjs" }, dependencies: { leftpad: "^1.0.0" } })
  );
  writeFileSync(join(root, "README.md"), "Run `npm run start`, then `npm run deploy`. See [guide](docs/guide.md).\n");
  mkdirSync(join(root, "src"));
  writeFileSync(join(root, "src", "a.mjs"), "// TODO: rename this\nexport const a = 1;\n");
  return root;
}

test("docs drift catches a README command with no script and a broken link", () => {
  const findings = docsDrift(fixture());
  assert.ok(findings.some((f) => f.title.includes("npm run deploy") && f.severity === "high"));
  assert.ok(findings.some((f) => f.title.includes("docs/guide.md")));
});

test("todo census finds TODOs with locations", () => {
  const findings = todoCensus(fixture());
  assert.equal(findings.length, 1);
  assert.match(findings[0].title, /src\/a\.mjs:1/);
});

test("dependency watch flags a major-behind pin and survives registry failure", async () => {
  const root = fixture();
  const okFetch = async () => ({ ok: true, json: async () => ({ version: "3.2.1" }) });
  const findings = await dependencyWatch(root, okFetch);
  assert.ok(findings.some((f) => f.kind === "dependency" && f.title.includes("3.2.1")));

  const downFetch = async () => {
    throw new Error("network down");
  };
  const offline = await dependencyWatch(root, downFetch);
  assert.ok(offline.some((f) => f.kind === "dependency-unchecked"));
});

test("ranking puts high severity first", () => {
  const ranked = rankFindings([
    { severity: "info", title: "b" },
    { severity: "high", title: "a" },
    { severity: "low", title: "c" }
  ]);
  assert.deepEqual(ranked.map((f) => f.severity), ["high", "low", "info"]);
});
