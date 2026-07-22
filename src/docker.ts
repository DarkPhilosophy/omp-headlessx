// Container-engine controller for the HeadlessX self-host stack.
//
// Bazzite and many atomic distros ship the `docker` CLI without a running
// Docker daemon; Podman is the real engine. We auto-detect: prefer `docker`
// when its daemon answers, otherwise fall back to `podman` (which runs the same
// compose file via its docker-compose provider). An explicit docker_bin config
// pins the choice. All lifecycle (clone/prepare/up/down/ps/logs) lives here so
// the install path can never drift away from the plugin.
import { spawn } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import {
  COMPOSE_ENV_FILE,
  COMPOSE_FILE,
  COMPOSE_OVERRIDE_FILE,
  COMPOSE_PROFILES,
  DOCKER_BIN,
  DOCKER_BIN_EXPLICIT,
  REPO_DIR,
} from "./config.ts";
import type { DockerRunResult } from "./types.ts";
import { errorMessage } from "./util.ts";

function runProcess(
  bin: string,
  args: string[],
  timeoutMs: number,
  cwd?: string,
): Promise<DockerRunResult> {
  const { promise, resolve } = Promise.withResolvers<DockerRunResult>();
  let stdout = "";
  let stderr = "";
  let settled = false;
  let child: ReturnType<typeof spawn>;
  try {
    child = spawn(bin, args, { cwd, env: process.env });
  } catch (error) {
    return Promise.resolve({ ok: false, code: -1, stdout: "", stderr: errorMessage(error) });
  }
  const timer = setTimeout(() => {
    if (settled) return;
    settled = true;
    child.kill("SIGTERM");
    resolve({ ok: false, code: -2, stdout, stderr: `${stderr}\n[timeout ${timeoutMs}ms]`.trim() });
  }, timeoutMs);
  child.stdout?.on("data", (chunk) => {
    stdout += String(chunk);
  });
  child.stderr?.on("data", (chunk) => {
    stderr += String(chunk);
  });
  child.on("error", (error) => {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    resolve({ ok: false, code: -1, stdout, stderr: errorMessage(error) });
  });
  child.on("close", (code) => {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    resolve({ ok: code === 0, code: code ?? -1, stdout, stderr });
  });
  return promise;
}

// A runtime is usable when `<bin> version --format {{.Server.Version}}` prints a
// non-empty server version. The docker CLI exits 0 even with no daemon but
// prints an empty server version, so the emptiness check is what rejects it.
async function serverVersion(bin: string, timeoutMs: number): Promise<string> {
  const result = await runProcess(bin, ["version", "--format", "{{.Server.Version}}"], timeoutMs);
  return result.ok ? result.stdout.trim() : "";
}

let cachedBin: string | undefined;

export async function resolveRuntime(timeoutMs = 8_000): Promise<string | undefined> {
  if (cachedBin) return cachedBin;
  const candidates = DOCKER_BIN_EXPLICIT ? [DOCKER_BIN] : ["docker", "podman"];
  for (const bin of candidates) {
    if (await serverVersion(bin, timeoutMs)) {
      cachedBin = bin;
      return bin;
    }
  }
  return undefined;
}

export async function runtimeInfo(timeoutMs = 8_000): Promise<{ bin?: string; version: string }> {
  const bin = await resolveRuntime(timeoutMs);
  if (!bin) return { version: "" };
  return { bin, version: await serverVersion(bin, timeoutMs) };
}

async function requireBin(timeoutMs: number): Promise<string> {
  const bin = await resolveRuntime(timeoutMs);
  if (!bin) throw new Error("no working container engine (docker daemon or podman) found");
  return bin;
}

function profileArgs(): string[] {
  const args: string[] = [];
  for (const profile of COMPOSE_PROFILES.split(",")
    .map((p) => p.trim())
    .filter(Boolean)) {
    args.push("--profile", profile);
  }
  return args;
}

export function writeComposeOverride(): void {
  const compose = readFileSync(COMPOSE_FILE, "utf8");
  const services: string[] = [];
  let currentService: string | undefined;
  let inServices = false;

  for (const line of compose.split(/\r?\n/)) {
    if (line === "services:") {
      inServices = true;
      continue;
    }
    if (inServices && /^\S/.test(line)) break;
    const service = line.match(/^ {2}([A-Za-z0-9._-]+):\s*(?:#.*)?$/)?.[1];
    if (service) {
      currentService = service;
      continue;
    }
    if (currentService && /^ {4}container_name:\s*\S/.test(line)) {
      services.push(currentService);
    }
  }

  const lines =
    services.length === 0
      ? ["services: {}"]
      : [
          "services:",
          ...services.flatMap((service) => [
            `  ${service}:`,
            `    container_name: omp-headlessx-${service}`,
          ]),
        ];
  writeFileSync(COMPOSE_OVERRIDE_FILE, `${lines.join("\n")}\n`, { mode: 0o600 });
}

function composeBaseArgs(): string[] {
  return [
    "compose",
    "--project-name",
    "omp-headlessx",
    "-f",
    COMPOSE_FILE,
    "-f",
    COMPOSE_OVERRIDE_FILE,
    "--env-file",
    COMPOSE_ENV_FILE,
    ...profileArgs(),
  ];
}

export async function dockerAvailable(timeoutMs = 8_000): Promise<boolean> {
  return (await resolveRuntime(timeoutMs)) !== undefined;
}

export function composeReady(): boolean {
  return (
    existsSync(COMPOSE_FILE) && existsSync(COMPOSE_ENV_FILE) && existsSync(COMPOSE_OVERRIDE_FILE)
  );
}

export async function composeUp(timeoutMs: number): Promise<DockerRunResult> {
  const bin = await requireBin(8_000);
  return runProcess(
    bin,
    [...composeBaseArgs(), "up", "-d", "--remove-orphans"],
    timeoutMs,
    REPO_DIR,
  );
}

export async function composeDown(
  timeoutMs: number,
  removeVolumes = false,
): Promise<DockerRunResult> {
  const bin = await requireBin(8_000);
  const args = [...composeBaseArgs(), "down"];
  if (removeVolumes) args.push("--volumes");
  return runProcess(bin, args, timeoutMs, REPO_DIR);
}

export async function composePs(timeoutMs = 15_000): Promise<DockerRunResult> {
  const bin = await requireBin(8_000);
  return runProcess(bin, [...composeBaseArgs(), "ps", "--format", "json"], timeoutMs, REPO_DIR);
}

export async function composeLogs(tail: number, timeoutMs = 20_000): Promise<DockerRunResult> {
  const bin = await requireBin(8_000);
  return runProcess(
    bin,
    [...composeBaseArgs(), "logs", "--no-color", "--tail", String(tail)],
    timeoutMs,
    REPO_DIR,
  );
}

export function gitClone(url: string, ref: string, timeoutMs: number): Promise<DockerRunResult> {
  return runProcess("git", ["clone", "--depth", "1", "--branch", ref, url, REPO_DIR], timeoutMs);
}

export function gitPull(timeoutMs: number): Promise<DockerRunResult> {
  return runProcess("git", ["pull", "--ff-only"], timeoutMs, REPO_DIR);
}
