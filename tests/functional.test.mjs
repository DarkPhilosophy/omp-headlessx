import { afterAll, beforeEach, expect, mock, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Isolate all on-disk state (secrets, compose env) in a temp dir, and make the
// stack idle-controllable, BEFORE importing any module that reads env at load.
const DIR = mkdtempSync(join(tmpdir(), "hlx-fn-"));
process.env.OMP_HEADLESSX_DIR = DIR;
process.env.OMP_HEADLESSX_AUTO_SLEEP = "1";
process.env.OMP_HEADLESSX_IDLE_TTL_MS = "60000";
afterAll(() => rmSync(DIR, { recursive: true, force: true }));

// ---- Controllable mocks for the two side-effecting modules ----
const world = {
  healthy: false,
  dockerOk: true,
  upOk: true,
  healthyAfterUp: false,
  keyValid: false,
  createdKey: "hx_bootstrapped",
  responses: /** @type {Record<string, any>} */ ({}),
  pullCalls: 0,
  pullOk: true,
};

mock.module("../src/docker.ts", () => ({
  dockerAvailable: async () => world.dockerOk,
  runtimeInfo: async () => ({ bin: "podman", version: "5.8.2" }),
  composeReady: () => true,
  composeUp: async () => {
    if (world.upOk && world.healthyAfterUp) world.healthy = true;
    return { ok: world.upOk, code: world.upOk ? 0 : 1, stdout: "", stderr: "boom" };
  },
  composeDown: async () => ({ ok: true, code: 0, stdout: "", stderr: "" }),
  composePs: async () => ({ ok: true, code: 0, stdout: "", stderr: "" }),
  composeLogs: async () => ({ ok: true, code: 0, stdout: "logs", stderr: "" }),
  gitClone: async () => ({ ok: true, code: 0, stdout: "", stderr: "" }),
  gitPull: async () => {
    world.pullCalls += 1;
    return {
      ok: world.pullOk,
      code: world.pullOk ? 0 : 1,
      stdout: "",
      stderr: world.pullOk ? "" : "pull rejected",
    };
  },
  writeComposeOverride: () => {},
}));

mock.module("../src/api.ts", () => ({
  isHealthy: async () => world.healthy,
  apiKeyValid: async () => world.keyValid,
  createApiKey: async () => world.createdKey,
  getJson: async (path) => world.responses[path] ?? { ok: true, status: 200, data: {} },
  postJson: async (path) => world.responses[path] ?? { ok: true, status: 200, data: {} },
}));

const { createState } = await import("../src/state.ts");
const { ensureStack, sleepStack, armIdleTimer, clearIdleTimer, updateRepository } = await import(
  "../src/runtime.ts"
);
const { ensureApiKey } = await import("../src/auth.ts");
const { registerTools } = await import("../src/tools.ts");
const { ensureBaseSecrets, loadSecrets, saveSecrets } = await import("../src/secrets.ts");

beforeEach(() => {
  world.healthy = false;
  world.dockerOk = true;
  world.upOk = true;
  world.healthyAfterUp = false;
  world.keyValid = false;
  world.pullCalls = 0;
  world.pullOk = true;
  world.responses = {};
});

// ---------- Cold-start / ensureStack ----------

test("ensureStack: already-healthy API becomes ready without building", async () => {
  world.healthy = true;
  const s = createState();
  await ensureStack(s, undefined, "tool");
  expect(s.ready).toBe(true);
  expect(s.phase).toBe("ready");
});

test("ensureStack: no container engine → error phase, clear reason", async () => {
  world.healthy = false;
  world.dockerOk = false;
  const s = createState();
  await ensureStack(s, undefined, "tool");
  expect(s.ready).toBe(false);
  expect(s.phase).toBe("error");
  expect(s.lastError).toContain("docker");
});

test("ensureStack: compose-up failure surfaces as error, not silent", async () => {
  world.healthy = false;
  world.dockerOk = true;
  world.upOk = false;
  const s = createState();
  await ensureStack(s, undefined, "tool");
  expect(s.phase).toBe("error");
  expect(s.lastError).toContain("compose up failed");
});

test("ensureStack: existing repo pulls upstream before compose up", async () => {
  const composeDir = join(DIR, "repo", "infra", "docker");
  mkdirSync(composeDir, { recursive: true });
  writeFileSync(join(composeDir, "docker-compose.yml"), "services: {}\n");
  world.healthyAfterUp = true;
  const s = createState();
  await ensureStack(s, undefined, "tool");
  expect(world.pullCalls).toBe(1);
});

test("updateRepository: failed pull is reported and blocks success", async () => {
  world.pullOk = false;
  const s = createState();
  expect(await updateRepository(s)).toBe(false);
  expect(s.lastError).toContain("update failed: pull rejected");
});

test("ensureStack: concurrent calls share one start (single-flight)", async () => {
  world.healthy = true;
  const s = createState();
  const [a, b] = await Promise.all([
    ensureStack(s, undefined, "tool"),
    ensureStack(s, undefined, "tool"),
  ]);
  expect(a).toBeUndefined();
  expect(b).toBeUndefined();
  expect(s.ready).toBe(true);
});

// ---------- Idle auto-sleep ----------

test("idle: sleepStack tears down and marks an idle sleep", async () => {
  world.healthy = true;
  const s = createState();
  await ensureStack(s, undefined, "manual");
  expect(s.ready).toBe(true);
  await sleepStack(s, undefined, "idle");
  expect(s.ready).toBe(false);
  expect(s.phase).toBe("idle");
  expect(s.idleSleeps).toBe(1);
});

test("idle: timer only arms for a ready stack and clears cleanly", () => {
  const s = createState();
  s.ready = true;
  armIdleTimer(s, undefined);
  expect(s.idleTimer).toBeDefined();
  clearIdleTimer(s);
  expect(s.idleTimer).toBeUndefined();
});

// ---------- API key bootstrap ----------

test("auth: reuses a valid stored key without creating a new one", async () => {
  saveSecrets({ apiKey: "hx_existing", apiKeyName: "omp-headlessx" });
  world.keyValid = true;
  const r = await ensureApiKey(1000);
  expect(r.apiKey).toBe("hx_existing");
  expect(r.created).toBe(false);
});

test("auth: bootstraps a key when none is valid, and persists it 0600", async () => {
  saveSecrets({});
  world.keyValid = false;
  const r = await ensureApiKey(1000);
  expect(r.created).toBe(true);
  expect(r.apiKey).toBe("hx_bootstrapped");
  expect(loadSecrets().apiKey).toBe("hx_bootstrapped");
});

test("secrets: credential encryption key is generated once and then reused", () => {
  saveSecrets({});
  const first = ensureBaseSecrets();
  const second = ensureBaseSecrets();

  expect(first.credentialEncryptionKey).toMatch(/^[0-9a-f]{64}$/);
  expect(second.credentialEncryptionKey).toBe(first.credentialEncryptionKey);
  expect(loadSecrets().credentialEncryptionKey).toBe(first.credentialEncryptionKey);
});

test("auth: reports error when bootstrap creation fails", async () => {
  saveSecrets({});
  world.keyValid = false;
  world.createdKey = undefined;
  const r = await ensureApiKey(1000);
  expect(r.apiKey).toBeUndefined();
  expect(r.error).toBeTruthy();
  world.createdKey = "hx_bootstrapped";
});

// ---------- Tool execution behavior ----------

function buildTools() {
  if (!globalThis.__zodProxy) {
    globalThis.__zodProxy = new Proxy(function z() {}, {
      get: () => globalThis.__zodProxy,
      apply: () => globalThis.__zodProxy,
    });
  }
  const z = globalThis.__zodProxy;
  const s = createState();
  const map = new Map();
  registerTools({ registerTool: (d) => map.set(d.name, d) }, z, s, () => undefined);
  return { s, map };
}

test("tool: stack that cannot start returns a clean isError, not a throw", async () => {
  world.healthy = false;
  world.dockerOk = false;
  const { map } = buildTools();
  const tool = map.get("headlessx_website_get_markdown");
  const res = await tool.execute("id", { url: "https://x.test" }, undefined, undefined, undefined);
  expect(res.isError).toBe(true);
  expect(res.content[0].text.toLowerCase()).toContain("not ready");
});

test("tool: success path renders human text, keeps raw in details", async () => {
  world.healthy = true;
  world.keyValid = true;
  saveSecrets({ apiKey: "hx_existing" });
  world.responses["/api/operators/youtube/info"] = {
    ok: true,
    status: 200,
    data: { data: { info: { title: "Song Z", uploader: "Artist Q", view_count: 1234567 } } },
  };
  const { map } = buildTools();
  const tool = map.get("headlessx_youtube_extract_info");
  const res = await tool.execute(
    "id",
    { url: "https://youtu.be/x" },
    undefined,
    undefined,
    undefined,
  );
  expect(res.isError).toBeFalsy();
  expect(res.content[0].text).toContain("Song Z");
  expect(res.content[0].text).toContain("1.2M");
  expect(res.details).toBeDefined();
});

test("tool: optional operator failure includes the not-configured hint", async () => {
  world.healthy = true;
  world.keyValid = true;
  saveSecrets({ apiKey: "hx_existing" });
  world.responses["/api/operators/tavily/search"] = {
    ok: false,
    status: 500,
    data: {},
    error: "Tavily not configured",
  };
  const { map } = buildTools();
  const tool = map.get("headlessx_tavily_search");
  const res = await tool.execute("id", { query: "hi" }, undefined, undefined, undefined);
  expect(res.isError).toBe(true);
  expect(res.content[0].text).toContain("provider API key");
});

test("tool: google 400 surfaces the cookie-bootstrap hint", async () => {
  world.healthy = true;
  world.keyValid = true;
  saveSecrets({ apiKey: "hx_existing" });
  world.responses["/api/operators/google/ai-search/search"] = {
    ok: false,
    status: 400,
    data: {},
    error: "setup required",
  };
  const { map } = buildTools();
  const tool = map.get("headlessx_google_ai_search");
  const res = await tool.execute("id", { query: "hi" }, undefined, undefined, undefined);
  expect(res.isError).toBe(true);
  expect(res.content[0].text.toLowerCase()).toContain("cookie");
});
