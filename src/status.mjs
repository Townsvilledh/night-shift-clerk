// Parses lines from shift-log.jsonl and returns a summary for the CLI
// Input: lines: array of strings (one per line from shift-log.jsonl)
// Output: {
//   startedAt: string|undefined,
//   deadline: string|undefined,
//   lastHeartbeat: string|undefined,
//   cyclesFinished: number,
//   lastEvent: string|undefined
// }

export function summariseShiftLog(lines) {
  // Defensive: Accept undefined/null/empty
  if (!lines || !lines.length) {
    return {
      startedAt: undefined,
      deadline: undefined,
      lastHeartbeat: undefined,
      cyclesFinished: 0,
      lastEvent: undefined
    };
  }
  let startedAt, deadline, lastHeartbeat, lastEvent;
  let cyclesFinished = 0;
  for (const rawLine of lines) {
    let entry;
    try {
      if (!rawLine.trim()) continue;
      entry = JSON.parse(rawLine);
    } catch (e) {
      continue; // Ignore broken lines
    }
    if (!startedAt && (entry.event === "shift_started" || entry.event === "shift_started_or_resumed")) {
      // For shift_started_or_resumed, prefer startedAt and deadline direct fields, else fallback
      startedAt = entry.startedAt || entry.at;
      if (entry.deadline) deadline = entry.deadline;
    }
    if (entry.event === "cycle_finished") {
      cyclesFinished += 1;
    }
    if (entry.event && entry.at) {
      lastEvent = entry.event;
      if (entry.event === "heartbeat") lastHeartbeat = entry.at;
    }
  }
  return {
    startedAt,
    deadline,
    lastHeartbeat,
    cyclesFinished,
    lastEvent
  };
}
