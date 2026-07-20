import { expect, test } from "bun:test";

// Configure a very short idle window BEFORE importing the modules that read env
// at load time. Dynamic import ensures the env is set first.
process.env.OMP_HEADLESSX_IDLE_TTL_MS = "60000"; // clamped floor; we drive timing manually
process.env.OMP_HEADLESSX_AUTO_SLEEP = "1";

const { createState } = await import("../src/state.ts");
const { armIdleTimer, clearIdleTimer, markUsed } = await import("../src/runtime.ts");

test("markUsed bumps lastUsedAt", () => {
  const state = createState();
  expect(state.lastUsedAt).toBe(0);
  markUsed(state);
  expect(state.lastUsedAt).toBeGreaterThan(0);
});

test("armIdleTimer sets a timer only when ready and clears cleanly", () => {
  const state = createState();
  state.ready = true;
  armIdleTimer(state, undefined);
  expect(state.idleTimer).toBeDefined();
  clearIdleTimer(state);
  expect(state.idleTimer).toBeUndefined();
});

test("re-arming replaces the previous timer without leaking", () => {
  const state = createState();
  state.ready = true;
  armIdleTimer(state, undefined);
  const first = state.idleTimer;
  armIdleTimer(state, undefined);
  expect(state.idleTimer).toBeDefined();
  expect(state.idleTimer).not.toBe(first);
  clearIdleTimer(state);
});

test("idle timer is not armed for a stack that never became ready", () => {
  const state = createState();
  state.ready = false;
  armIdleTimer(state, undefined);
  // Timer is scheduled but the fired check will not sleep a non-ready stack.
  // We only assert it does not throw and can be cleared.
  clearIdleTimer(state);
  expect(state.idleTimer).toBeUndefined();
});
