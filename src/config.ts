// HeadlessX extension configuration: constants, ~/.omp/agent/headlessx.yml loading,
// and env-var overrides. Env vars (OMP_HEADLESSX_*) always take priority over the
// YAML file; unknown keys are ignored; a malformed file falls back to env-only.
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { asNumber, parseBool } from "./util.ts";

export const EXTENSION_NAME = "omp-headlessx";
export const EXTENSION_VERSION = "0.1.0";

export const AGENT_DIR = process.env.PI_CODING_AGENT_DIR || join(homedir(), ".omp", "agent");
export const DATA_DIR = process.env.OMP_HEADLESSX_DIR || join(AGENT_DIR, "headlessx");
export const CONFIG_PATH = process.env.OMP_HEADLESSX_CONFIG || join(AGENT_DIR, "headlessx.yml");
export const STATE_PATH = join(DATA_DIR, "state.json");
export const SECRETS_PATH = join(DATA_DIR, "secrets.json");
export const REPO_DIR = process.env.OMP_HEADLESSX_REPO || join(DATA_DIR, "repo");
export const COMPOSE_FILE = join(REPO_DIR, "infra", "docker", "docker-compose.yml");
export const COMPOSE_ENV_FILE = join(DATA_DIR, "docker.env");
export const COMPOSE_OVERRIDE_FILE = join(DATA_DIR, "docker.override.yml");

export const DEFAULT_API_URL = "http://127.0.0.1:38473";
export const DEFAULT_API_HOST_PORT = 38473;
// Upstream compose is profile-gated: the api service depends on postgres/yt-engine
// which only exist under "all", so partial profiles produce an invalid project.
export const DEFAULT_COMPOSE_PROFILES = "all";
export const DEFAULT_REPO_URL = "https://github.com/saifyxpro/HeadlessX.git";
export const DEFAULT_REPO_REF = "main";
export const DEFAULT_IDLE_TTL_MS = 15 * 60 * 1000;
export const DEFAULT_READY_TIMEOUT_MS = 180_000;
// First-run image builds download the ~713MB Headfox browser + GeoIP and build
// the Next.js web app, which far exceeds the health-wait window. The compose-up
// (build) phase gets its own generous timeout so we never SIGTERM a live build.
export const DEFAULT_BUILD_TIMEOUT_MS = 30 * 60 * 1000;
export const DEFAULT_TOOL_TIMEOUT_MS = 120_000;
export const DEFAULT_HEALTH_PATH = "/api/health";
export const API_KEY_NAME = "omp-headlessx";

type YamlMap = Record<string, unknown>;

function loadYamlMap(path: string): YamlMap {
  if (!existsSync(path)) return {};
  try {
    const text = readFileSync(path, "utf8");
    // Minimal YAML subset: key: value pairs, # comments, no nesting required for v1.
    const out: YamlMap = {};
    for (const raw of text.split(/\r?\n/)) {
      const line = raw.replace(/#.*$/, "").trim();
      if (!line) continue;
      const m = /^([A-Za-z0-9_.-]+)\s*:\s*(.*)$/.exec(line);
      if (!m) continue;
      const key = m[1];
      let value: unknown = m[2].trim();
      if (value === "") continue;
      if (
        (typeof value === "string" && value.startsWith('"') && value.endsWith('"')) ||
        (typeof value === "string" && value.startsWith("'") && value.endsWith("'"))
      ) {
        value = value.slice(1, -1);
      } else if (typeof value === "string" && /^(true|false)$/i.test(value)) {
        value = /^true$/i.test(value);
      } else if (typeof value === "string" && /^-?\d+(\.\d+)?$/.test(value)) {
        value = Number(value);
      }
      out[key] = value;
    }
    return out;
  } catch {
    return {};
  }
}

const fileCfg = loadYamlMap(CONFIG_PATH);

function envOrFile(envKey: string, fileKey: string): unknown {
  if (process.env[envKey] !== undefined) return process.env[envKey];
  return fileCfg[fileKey];
}

function envOrFileString(envKey: string, fileKey: string, fallback: string): string {
  const v = envOrFile(envKey, fileKey);
  if (v == null || v === "") return fallback;
  return String(v);
}

function envOrFileNumber(envKey: string, fileKey: string, fallback: number): number {
  return asNumber(envOrFile(envKey, fileKey), fallback);
}

function envOrFileBool(envKey: string, fileKey: string, fallback: boolean): boolean {
  const v = envOrFile(envKey, fileKey);
  if (v === undefined) return fallback;
  return parseBool(v, fallback);
}

export const ENABLED = envOrFileBool("OMP_HEADLESSX_ENABLED", "enabled", true);
export const AUTO_START = envOrFileBool("OMP_HEADLESSX_AUTO_START", "auto_start", true);
export const AUTO_SLEEP = envOrFileBool("OMP_HEADLESSX_AUTO_SLEEP", "auto_sleep", true);
export const IDLE_TTL_MS = Math.max(
  60_000,
  envOrFileNumber("OMP_HEADLESSX_IDLE_TTL_MS", "idle_ttl_ms", DEFAULT_IDLE_TTL_MS),
);
export const READY_TIMEOUT_MS = Math.max(
  10_000,
  envOrFileNumber("OMP_HEADLESSX_READY_TIMEOUT_MS", "ready_timeout_ms", DEFAULT_READY_TIMEOUT_MS),
);
export const BUILD_TIMEOUT_MS = Math.max(
  READY_TIMEOUT_MS,
  envOrFileNumber("OMP_HEADLESSX_BUILD_TIMEOUT_MS", "build_timeout_ms", DEFAULT_BUILD_TIMEOUT_MS),
);
export const TOOL_TIMEOUT_MS = Math.max(
  5_000,
  envOrFileNumber("OMP_HEADLESSX_TOOL_TIMEOUT_MS", "tool_timeout_ms", DEFAULT_TOOL_TIMEOUT_MS),
);
export const API_URL = envOrFileString("OMP_HEADLESSX_URL", "api_url", DEFAULT_API_URL).replace(
  /\/$/,
  "",
);
export const API_HOST_PORT = envOrFileNumber(
  "OMP_HEADLESSX_API_PORT",
  "api_port",
  DEFAULT_API_HOST_PORT,
);
export const COMPOSE_PROFILES = envOrFileString(
  "OMP_HEADLESSX_PROFILES",
  "compose_profiles",
  DEFAULT_COMPOSE_PROFILES,
);
export const REPO_URL = envOrFileString("OMP_HEADLESSX_REPO_URL", "repo_url", DEFAULT_REPO_URL);
export const REPO_REF = envOrFileString("OMP_HEADLESSX_REPO_REF", "repo_ref", DEFAULT_REPO_REF);
export const DOCKER_BIN = envOrFileString("OMP_HEADLESSX_DOCKER", "docker_bin", "docker");
export const DOCKER_BIN_EXPLICIT =
  process.env.OMP_HEADLESSX_DOCKER !== undefined || fileCfg.docker_bin !== undefined;
export const HEALTH_PATH = envOrFileString(
  "OMP_HEADLESSX_HEALTH_PATH",
  "health_path",
  DEFAULT_HEALTH_PATH,
);
export const INCLUDE_YOUTUBE = envOrFileBool("OMP_HEADLESSX_YOUTUBE", "include_youtube", true);
export const INCLUDE_OPTIONAL_AI = envOrFileBool(
  "OMP_HEADLESSX_OPTIONAL_AI",
  "include_optional_ai",
  true,
);

export function apiPort(apiUrl = API_URL): number {
  try {
    return Number(new URL(apiUrl).port || API_HOST_PORT);
  } catch {
    return API_HOST_PORT;
  }
}

export function apiPath(path: string, apiUrl = API_URL): string {
  return `${apiUrl}${path.startsWith("/") ? path : `/${path}`}`;
}

export function configSummary(): Record<string, unknown> {
  return {
    enabled: ENABLED,
    auto_start: AUTO_START,
    auto_sleep: AUTO_SLEEP,
    idle_ttl_ms: IDLE_TTL_MS,
    ready_timeout_ms: READY_TIMEOUT_MS,
    tool_timeout_ms: TOOL_TIMEOUT_MS,
    api_url: API_URL,
    api_port: apiPort(),
    compose_profiles: COMPOSE_PROFILES,
    repo_dir: REPO_DIR,
    repo_url: REPO_URL,
    repo_ref: REPO_REF,
    data_dir: DATA_DIR,
    include_youtube: INCLUDE_YOUTUBE,
    include_optional_ai: INCLUDE_OPTIONAL_AI,
  };
}
