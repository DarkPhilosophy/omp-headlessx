// OMP HeadlessX integration: idle-by-default Docker lifecycle + native operator
// tools. Nothing starts until a tool or /headlessx start is invoked; an idle
// timer auto-sleeps the stack to reclaim resources.
import type { ExtensionAPI, ExtensionCommandContext } from "@oh-my-pi/pi-coding-agent";
import type { ZodLike } from "./catalog.ts";
import { completeCommand, helpLines, SUBCOMMANDS } from "./commands.ts";
import {
  API_URL,
  configSummary,
  DATA_DIR,
  EXTENSION_VERSION,
  IDLE_TTL_MS,
  REPO_DIR,
} from "./config.ts";
import { composeLogs } from "./docker.ts";
import {
  clearIdleTimer,
  ensureStack,
  sleepStack,
  stackStatus,
  updateRepository,
} from "./runtime.ts";
import { loadSecrets, maskKey } from "./secrets.ts";
import { createState } from "./state.ts";
import { registerTools } from "./tools.ts";
import type { HeadlessxCtx } from "./types.ts";
import { clip, errorMessage, isMainSession, stableJson } from "./util.ts";

interface ToolRegistrar {
  registerTool(definition: unknown): void;
}

function fmtTime(value: number | null | undefined): string {
  if (!value) return "never";
  const delta = Date.now() - value;
  if (delta < 60_000) return `${Math.round(delta / 1000)}s ago`;
  if (delta < 3_600_000) return `${Math.round(delta / 60_000)}m ago`;
  return `${Math.round(delta / 3_600_000)}h ago`;
}

export default function headlessxExtension(pi: ExtensionAPI): void {
  const legacyZod = (pi.zod as unknown as { z?: ZodLike } | undefined) ?? undefined;
  const z = legacyZod?.z ?? (pi.zod as unknown as ZodLike | undefined) ?? undefined;
  const toolRegistrar = pi as unknown as ToolRegistrar;
  pi.setLabel?.("HeadlessX");

  const state = createState();
  let latestCtx: HeadlessxCtx | undefined;

  registerTools(toolRegistrar, z, state, () => latestCtx);

  pi.on("session_start", async (_event, ctx) => {
    if (isMainSession(ctx as HeadlessxCtx)) {
      latestCtx = ctx as HeadlessxCtx;
      state.sessionId = (ctx as HeadlessxCtx)?.sessionManager?.getSessionId?.() || state.sessionId;
    }
    // Idle by default: never auto-start on session start. Cold start happens on
    // first tool call or /headlessx start.
  });

  pi.on("session_shutdown", async () => {
    clearIdleTimer(state);
    // The stack is a shared local daemon; do not tear it down on session exit.
  });

  const command = {
    description:
      "Manage HeadlessX: status, start, stop, restart, logs, config, version, key, update, on, off, help",
    getArgumentCompletions: (prefix: string) => completeCommand(prefix),
    handler: async (args: string, ctx: ExtensionCommandContext): Promise<void> => {
      const hctx = ctx as unknown as HeadlessxCtx;
      if (isMainSession(hctx)) latestCtx = hctx;
      const [sub = "status", ...rest] = String(args ?? "")
        .trim()
        .split(/\s+/)
        .filter(Boolean);
      const say = (message: string, level: "info" | "warning" | "error" = "info") =>
        ctx.ui.notify(message, level);

      try {
        switch (sub) {
          case "status": {
            const status = await stackStatus(state);
            say(`HeadlessX status\n${stableJson(status)}`);
            return;
          }
          case "start": {
            await ensureStack(state, hctx, "manual");
            say(
              state.ready
                ? "HeadlessX stack is ready."
                : `HeadlessX start failed: ${state.lastError || "unknown"}.`,
              state.ready ? "info" : "error",
            );
            return;
          }
          case "stop": {
            await sleepStack(state, hctx, "manual");
            say("HeadlessX stack stopped.");
            return;
          }
          case "restart": {
            await sleepStack(state, hctx, "manual");
            await ensureStack(state, hctx, "manual");
            say(
              state.ready ? "HeadlessX restarted." : `Restart failed: ${state.lastError}.`,
              state.ready ? "info" : "error",
            );
            return;
          }
          case "logs": {
            const tail = Number(rest[0]) || 100;
            const result = await composeLogs(tail);
            say(
              `HeadlessX logs (tail ${tail})\n${clip(result.stdout || result.stderr || "(no output)", 20_000)}`,
            );
            return;
          }
          case "config":
            say(`HeadlessX config\n${stableJson(configSummary())}`);
            return;
          case "version":
            say(
              [
                `omp-headlessx ${EXTENSION_VERSION}`,
                `api: ${API_URL}`,
                `data: ${DATA_DIR}`,
                `repo: ${REPO_DIR}`,
                `idle sleep: ${Math.round(IDLE_TTL_MS / 60_000)}m`,
                `phase: ${state.phase}`,
                `ready: ${state.ready}`,
                `last used: ${fmtTime(state.lastUsedAt)}`,
              ].join("\n"),
            );
            return;
          case "key": {
            const secrets = loadSecrets();
            say(
              `HeadlessX operator key: ${maskKey(secrets.apiKey)} (name: ${secrets.apiKeyName ?? "n/a"})`,
            );
            return;
          }
          case "update": {
            const updated = await updateRepository(state);
            say(
              updated
                ? "HeadlessX repository and Compose environment updated. Restart to apply changes."
                : `HeadlessX update failed: ${state.lastError || "unknown error"}`,
              updated ? "info" : "error",
            );
            return;
          }
          case "on":
            state.enabled = true;
            say("HeadlessX enabled for this session.");
            return;
          case "off":
            state.enabled = false;
            say("HeadlessX disabled for this session (stack left as-is).");
            return;
          case "help":
            say(["HeadlessX commands:", ...helpLines()].join("\n"));
            return;
          default:
            say(
              [`Unknown subcommand: ${sub}`, "", "HeadlessX commands:", ...helpLines()].join("\n"),
              "warning",
            );
            return;
        }
      } catch (error) {
        say(`headlessx error: ${errorMessage(error)}`, "error");
      }
    },
  };

  pi.registerCommand("headlessx", command);
  void SUBCOMMANDS;
}
