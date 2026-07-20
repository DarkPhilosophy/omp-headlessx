// Per-factory-call mutable runtime state plus durable persistence of the
// last-used / last-error markers to ~/.omp/agent/headlessx/state.json.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { DATA_DIR, ENABLED, STATE_PATH } from "./config.ts";
import type { HeadlessxPersistedState, HeadlessxState } from "./types.ts";
import { ensureDir, isRecord } from "./util.ts";

export function createState(): HeadlessxState {
  return {
    phase: "idle",
    enabled: ENABLED,
    lastUsedAt: 0,
    lastStartedAt: 0,
    lastStoppedAt: 0,
    lastError: "",
    startCount: 0,
    stopCount: 0,
    toolCalls: 0,
    coldStarts: 0,
    idleSleeps: 0,
    ready: false,
    starting: null,
    stopping: null,
    idleTimer: undefined,
    sessionId: "",
  };
}

export function readPersisted(): HeadlessxPersistedState {
  if (!existsSync(STATE_PATH)) return {};
  try {
    const parsed = JSON.parse(readFileSync(STATE_PATH, "utf8"));
    return isRecord(parsed) ? (parsed as HeadlessxPersistedState) : {};
  } catch {
    return {};
  }
}

export function writePersisted(state: HeadlessxState): void {
  ensureDir(DATA_DIR);
  const payload: HeadlessxPersistedState = {
    lastUsedAt: state.lastUsedAt || undefined,
    lastStartedAt: state.lastStartedAt || undefined,
    lastStoppedAt: state.lastStoppedAt || undefined,
    lastError: state.lastError || undefined,
    repoReady: true,
    version: "0.1.0",
  };
  try {
    writeFileSync(STATE_PATH, `${JSON.stringify(payload, null, 2)}\n`);
  } catch {
    /* best effort */
  }
}
