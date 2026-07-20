import { expect, test } from "bun:test";
import headlessxExtension from "../src/index.ts";

// A permissive proxy standing in for the host zod module.
const fakeZod = new Proxy(function z() {}, {
  get: () => fakeZod,
  apply: () => fakeZod,
});

function loadExtension(overrides = {}) {
  const tools = new Map();
  const commands = new Map();
  const events = new Map();
  headlessxExtension({
    zod: fakeZod,
    setLabel() {},
    logger: { warn() {}, error() {} },
    on(event, handler) {
      events.set(event, handler);
    },
    registerTool(def) {
      if (def?.name) tools.set(def.name, def);
    },
    registerCommand(name, def) {
      commands.set(name, def);
    },
    registerFlag() {},
    ...overrides,
  });
  return { tools, commands, events };
}

test("registers the full headlessx_* operator surface as native tools", () => {
  const { tools } = loadExtension();
  expect(tools.has("headlessx_website_get_markdown")).toBe(true);
  expect(tools.has("headlessx_google_ai_search")).toBe(true);
  expect(tools.has("headlessx_job_get_metrics")).toBe(true);
  // 19 operator tools when youtube + optional AI are enabled by default.
  expect(tools.size).toBeGreaterThanOrEqual(18);
});

test("registers the /headlessx command with completions", () => {
  const { commands } = loadExtension();
  const cmd = commands.get("headlessx");
  expect(cmd).toBeDefined();
  const completions = cmd.getArgumentCompletions("st");
  expect(completions.map((c) => c.value)).toContain("status");
  expect(completions.map((c) => c.value)).toContain("start");
});

test("session_start does NOT cold-start the stack (idle by default)", async () => {
  let notified = false;
  const { events } = loadExtension();
  const start = events.get("session_start");
  expect(start).toBeDefined();
  await start(
    {},
    {
      hasUI: true,
      ui: {
        notify() {
          notified = true;
        },
      },
      sessionManager: { getSessionId: () => "test-session" },
    },
  );
  // Idle-by-default contract: no docker action, no notification on session start.
  expect(notified).toBe(false);
});

test("skips tool registration when zod is unavailable but still loads", () => {
  const { tools, commands } = loadExtension({ zod: undefined });
  expect(tools.size).toBe(0);
  expect(commands.has("headlessx")).toBe(true);
});
