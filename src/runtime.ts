// Lifecycle orchestration: cold-start on first demand, idle auto-sleep timer.
//
// The stack stays fully idle (nothing running) until a tool or /headlessx start
// is invoked. Every use bumps lastUsedAt and re-arms the idle timer; when the
// timer fires with no activity in the window, the stack is torn down to reclaim
// resources. Provisioning (clone + env) is lazy and only runs on first start.
import { existsSync } from "node:fs";
import { isHealthy } from "./api.ts";
import {
  AUTO_SLEEP,
  AUTO_START,
  BUILD_TIMEOUT_MS,
  IDLE_TTL_MS,
  READY_TIMEOUT_MS,
  REPO_DIR,
  REPO_REF,
  REPO_URL,
} from "./config.ts";
import {
  composeDown,
  composePs,
  composeReady,
  composeUp,
  dockerAvailable,
  gitClone,
  gitPull,
  runtimeInfo,
  writeComposeOverride,
} from "./docker.ts";
import { ensureBaseSecrets, writeComposeEnv } from "./secrets.ts";
import { writePersisted } from "./state.ts";
import type { EnsureReason, HeadlessxCtx, HeadlessxState } from "./types.ts";
import { errorMessage, sleep } from "./util.ts";

function notify(
  ctx: HeadlessxCtx | undefined,
  message: string,
  level: "info" | "warning" | "error" = "info",
): void {
  try {
    ctx?.ui?.notify?.(`headlessx: ${message}`, level);
  } catch {
    /* headless contexts have no UI */
  }
}

export function markUsed(state: HeadlessxState): void {
  state.lastUsedAt = Date.now();
}

export function clearIdleTimer(state: HeadlessxState): void {
  if (state.idleTimer) {
    clearTimeout(state.idleTimer);
    state.idleTimer = undefined;
  }
}

// Re-arm the idle countdown. Fires a single check after IDLE_TTL_MS; if no use
// happened in the window, the stack sleeps. Otherwise it schedules the residual.
export function armIdleTimer(state: HeadlessxState, ctx: HeadlessxCtx | undefined): void {
  if (!AUTO_SLEEP) return;
  clearIdleTimer(state);
  state.idleTimer = setTimeout(() => {
    const idleFor = Date.now() - state.lastUsedAt;
    if (idleFor >= IDLE_TTL_MS && state.ready && !state.starting) {
      void sleepStack(state, ctx, "idle");
    } else if (state.ready) {
      const residual = Math.max(1_000, IDLE_TTL_MS - idleFor);
      state.idleTimer = setTimeout(() => armIdleTimer(state, ctx), residual);
    }
  }, IDLE_TTL_MS);
  state.idleTimer.unref?.();
}

async function provisionRepo(state: HeadlessxState, strictUpdate = false): Promise<boolean> {
  ensureBaseSecrets();
  if (!existsSync(REPO_DIR) || !existsSync(`${REPO_DIR}/infra/docker/docker-compose.yml`)) {
    const clone = await gitClone(REPO_URL, REPO_REF, 300_000);
    if (!clone.ok) {
      state.lastError = `clone failed: ${clone.stderr.trim() || clone.stdout.trim()}`.slice(0, 400);
      return false;
    }
  } else {
    const pull = await gitPull(300_000);
    if (!pull.ok && strictUpdate) {
      state.lastError = `update failed: ${pull.stderr.trim() || pull.stdout.trim()}`.slice(0, 400);
      return false;
    }
  }
  writeComposeEnv(ensureBaseSecrets());
  writeComposeOverride();
  if (composeReady()) return true;
  state.lastError = "compose files are unavailable after repository provisioning";
  return false;
}

export function updateRepository(state: HeadlessxState): Promise<boolean> {
  return provisionRepo(state, true);
}

async function waitForReady(deadlineMs: number): Promise<boolean> {
  const end = Date.now() + deadlineMs;
  while (Date.now() < end) {
    if (await isHealthy()) return true;
    await sleep(3_000);
  }
  return isHealthy();
}

// Cold-start (or connect). Idempotent and single-flight via state.starting.
export function ensureStack(
  state: HeadlessxState,
  ctx: HeadlessxCtx | undefined,
  reason: EnsureReason,
): Promise<void> {
  if (reason === "tool" || reason === "manual" || reason === "command") markUsed(state);

  if (state.ready) {
    armIdleTimer(state, ctx);
    return Promise.resolve();
  }
  if (state.starting) return state.starting;

  const { promise, resolve } = Promise.withResolvers<void>();
  state.starting = promise;
  state.phase = "starting";

  void (async () => {
    try {
      if (await isHealthy()) {
        state.ready = true;
        state.phase = "ready";
        armIdleTimer(state, ctx);
        return;
      }

      if (!AUTO_START && reason === "tool") {
        state.lastError =
          "automatic startup is disabled; use /headlessx start to launch the stack manually";
        state.phase = "error";
        notify(ctx, state.lastError, "error");
        return;
      }

      if (!(await dockerAvailable())) {
        state.lastError = "docker is not available on PATH";
        state.phase = "error";
        notify(ctx, "docker not available; cannot start stack", "error");
        return;
      }

      notify(ctx, "cold start — provisioning and launching stack (first run is slow)");
      if (!(await provisionRepo(state))) {
        state.phase = "error";
        notify(ctx, state.lastError || "provisioning failed", "error");
        return;
      }
      const up = await composeUp(BUILD_TIMEOUT_MS);
      if (!up.ok) {
        state.lastError = `compose up failed: ${up.stderr.trim() || up.stdout.trim()}`.slice(
          0,
          400,
        );
        state.phase = "error";
        notify(ctx, "compose up failed; see /headlessx logs", "error");
        return;
      }

      const ready = await waitForReady(READY_TIMEOUT_MS);
      if (!ready) {
        state.lastError = "stack did not become healthy before timeout";
        state.phase = "error";
        notify(ctx, "stack unhealthy after start; check /headlessx status", "error");
        return;
      }

      state.ready = true;
      state.phase = "ready";
      state.lastStartedAt = Date.now();
      state.startCount += 1;
      state.coldStarts += 1;
      state.lastError = "";
      markUsed(state);
      armIdleTimer(state, ctx);
      writePersisted(state);
      notify(ctx, "stack ready");
    } catch (error) {
      state.lastError = errorMessage(error);
      state.phase = "error";
    } finally {
      state.starting = null;
      resolve();
    }
  })();

  return promise;
}

// Graceful teardown. `reason === "idle"` marks an auto-sleep for stats.
export function sleepStack(
  state: HeadlessxState,
  ctx: HeadlessxCtx | undefined,
  reason: "idle" | "manual",
): Promise<void> {
  if (state.stopping) return state.stopping;
  clearIdleTimer(state);

  const { promise, resolve } = Promise.withResolvers<void>();
  state.stopping = promise;
  state.phase = "stopping";

  void (async () => {
    try {
      const down = await composeDown(120_000, false);
      if (!down.ok) {
        state.lastError = `compose down failed: ${down.stderr.trim()}`.slice(0, 400);
      } else {
        state.lastError = "";
      }
      state.ready = false;
      state.phase = "idle";
      state.lastStoppedAt = Date.now();
      state.stopCount += 1;
      if (reason === "idle") {
        state.idleSleeps += 1;
        notify(ctx, `auto-slept after ${Math.round(IDLE_TTL_MS / 60000)}m idle`);
      } else {
        notify(ctx, "stack stopped");
      }
      writePersisted(state);
    } catch (error) {
      state.lastError = errorMessage(error);
    } finally {
      state.stopping = null;
      resolve();
    }
  })();

  return promise;
}

export async function stackStatus(state: HeadlessxState): Promise<Record<string, unknown>> {
  const healthy = await isHealthy();
  const engine = await runtimeInfo();
  let containers: unknown;
  if (healthy || state.ready) {
    const ps = await composePs();
    if (ps.ok) {
      containers = ps.stdout
        .split(/\r?\n/)
        .filter(Boolean)
        .map((line) => {
          try {
            return JSON.parse(line);
          } catch {
            return line;
          }
        });
    }
  }
  return {
    phase: healthy ? "ready" : state.phase,
    engine: engine.bin ?? "(none: no docker daemon or podman)",
    engineVersion: engine.version || null,
    healthy,
    ready: state.ready,
    idleTtlMs: IDLE_TTL_MS,
    autoSleep: AUTO_SLEEP,
    lastUsedAt: state.lastUsedAt || null,
    lastStartedAt: state.lastStartedAt || null,
    lastStoppedAt: state.lastStoppedAt || null,
    coldStarts: state.coldStarts,
    idleSleeps: state.idleSleeps,
    toolCalls: state.toolCalls,
    lastError: state.lastError || null,
    containers: containers ?? null,
  };
}
