import assert from "node:assert/strict";
import { summariseShiftLog } from "../src/status.mjs";
import test from "node:test";
import { join } from "node:path";
import { existsSync, writeFileSync, mkdirSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";

// 1. Finished shift

test("summarises a finished shift", () => {
  const lines = [
    '{"at":"2024-06-07T01:00:00Z","event":"shift_started_or_resumed","startedAt":"2024-06-07T01:00:00Z","deadline":"2024-06-07T07:00:00Z"}',
    '{"at":"2024-06-07T01:05:00Z","event":"cycle_finished"}',
    '{"at":"2024-06-07T07:00:00Z","event":"shift_finished"}'
  ];
  const result = summariseShiftLog(lines);
  assert.equal(result.startedAt, "2024-06-07T01:00:00Z");
  assert.equal(result.deadline, "2024-06-07T07:00:00Z");
  assert.equal(result.cyclesFinished, 1);
  assert.equal(result.lastEvent, "shift_finished");
});

// 2. Running shift with heartbeats

test("summarises a running shift with heartbeats", () => {
  const lines = [
    '{"at":"2024-06-07T01:00:00Z","event":"shift_started_or_resumed","startedAt":"2024-06-07T01:00:00Z","deadline":"2024-06-07T07:00:00Z"}',
    '{"at":"2024-06-07T01:10:00Z","event":"heartbeat"}',
    '{"at":"2024-06-07T01:29:00Z","event":"cycle_finished"}',
    '{"at":"2024-06-07T01:50:00Z","event":"heartbeat"}',
    '{"at":"2024-06-07T02:10:00Z","event":"cycle_finished"}'
  ];
  const result = summariseShiftLog(lines);
  assert.equal(result.startedAt, "2024-06-07T01:00:00Z");
  assert.equal(result.deadline, "2024-06-07T07:00:00Z");
  assert.equal(result.cyclesFinished, 2);
  assert.equal(result.lastHeartbeat, "2024-06-07T01:50:00Z");
  assert.equal(result.lastEvent, "cycle_finished");
});

// 3. Empty/missing log handled gracefully

test("handles empty or missing log", () => {
  const result1 = summariseShiftLog(undefined);
  const result2 = summariseShiftLog([]);
  const result3 = summariseShiftLog([""]);
  assert.deepEqual(result1, {
    startedAt: undefined,
    deadline: undefined,
    lastHeartbeat: undefined,
    cyclesFinished: 0,
    lastEvent: undefined
  });
  assert.deepEqual(result2, result1);
  assert.deepEqual(result3, result1);
});
