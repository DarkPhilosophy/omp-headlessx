// Register the native headlessx_* tools. Each execute() ensures the stack is
// warm (cold-start on first demand), resolves the API key, calls the REST
// endpoint, and re-arms the idle timer. Optional operators (Tavily/Exa) still
// register but return a clear "not configured" error when their key is absent.
import { getJson, postJson } from "./api.ts";
import { ensureApiKey } from "./auth.ts";
import { CATALOG, type CatalogEntry, type ZodLike } from "./catalog.ts";
import { INCLUDE_OPTIONAL_AI, INCLUDE_YOUTUBE, TOOL_TIMEOUT_MS } from "./config.ts";
import { armIdleTimer, ensureStack, markUsed } from "./runtime.ts";
import type { HeadlessxCtx, HeadlessxState, ToolResult } from "./types.ts";
import { clip, errorMessage, isRecord, stableJson } from "./util.ts";

interface ToolRegistrar {
  registerTool(definition: unknown): void;
}

function renderResult(entry: CatalogEntry, data: unknown): string {
  if (isRecord(data)) {
    if (typeof data.markdown === "string" && data.markdown.trim()) return data.markdown;
    if (
      isRecord(data.data) &&
      typeof data.data.markdown === "string" &&
      data.data.markdown.trim()
    ) {
      return data.data.markdown;
    }
  }
  return `### ${entry.label}\n\n\`\`\`json\n${clip(stableJson(data), 60_000)}\n\`\`\``;
}

async function executeEntry(
  entry: CatalogEntry,
  params: Record<string, unknown>,
  state: HeadlessxState,
  ctx: HeadlessxCtx | undefined,
  signal: AbortSignal | undefined,
): Promise<ToolResult> {
  state.toolCalls += 1;
  markUsed(state);

  await ensureStack(state, ctx, "tool");
  if (!state.ready) {
    return {
      content: [
        {
          type: "text",
          text: `HeadlessX stack is not ready: ${state.lastError || "unknown error"}. Try /headlessx status.`,
        },
      ],
      isError: true,
    };
  }

  const key = await ensureApiKey(TOOL_TIMEOUT_MS);
  if (!key.apiKey) {
    return {
      content: [
        { type: "text", text: `HeadlessX API key unavailable: ${key.error ?? "unknown"}.` },
      ],
      isError: true,
    };
  }

  const req = entry.build(params);
  const response =
    req.method === "GET"
      ? await getJson(req.path, key.apiKey, signal, TOOL_TIMEOUT_MS)
      : await postJson(req.path, key.apiKey, req.body ?? {}, signal, TOOL_TIMEOUT_MS);

  armIdleTimer(state, ctx);

  if (!response.ok) {
    const hint =
      entry.group === "google" && response.status === 400
        ? " (Google AI Search needs a one-time cookie bootstrap in the dashboard playground.)"
        : entry.optional
          ? " (This operator needs its provider API key configured in the stack.)"
          : "";
    return {
      content: [
        {
          type: "text",
          text: `${entry.label} failed: ${response.error ?? "request error"}.${hint}`,
        },
      ],
      details: response.data,
      isError: true,
    };
  }

  return {
    content: [{ type: "text", text: renderResult(entry, response.data) }],
    details: response.data,
  };
}

function entryEnabled(entry: CatalogEntry): boolean {
  if (entry.group === "youtube" && !INCLUDE_YOUTUBE) return false;
  if (entry.optional && !INCLUDE_OPTIONAL_AI) return false;
  return true;
}

export function registerTools(
  pi: ToolRegistrar,
  z: ZodLike | undefined,
  state: HeadlessxState,
  getCtx: () => HeadlessxCtx | undefined,
): string[] {
  if (!z) return [];
  const registered: string[] = [];
  for (const entry of CATALOG) {
    if (!entryEnabled(entry)) continue;
    pi.registerTool({
      name: entry.name,
      label: entry.label,
      // Parity with headroom's native tool registration: "essential" keeps the
      // tool top-level (a real native OMP tool) instead of a deferred/discoverable
      // device. Without this OMP 17 defers extension tools out of the payload.
      loadMode: "essential",
      description: entry.description,
      parameters: entry.schema(z),
      async execute(
        _toolCallId: string,
        params: Record<string, unknown>,
        signal: AbortSignal | undefined,
        _onUpdate: unknown,
        ctx: HeadlessxCtx | undefined,
      ): Promise<ToolResult> {
        try {
          return await executeEntry(entry, params ?? {}, state, ctx ?? getCtx(), signal);
        } catch (error) {
          return {
            content: [{ type: "text", text: `${entry.label} error: ${errorMessage(error)}` }],
            isError: true,
          };
        }
      },
    });
    registered.push(entry.name);
  }
  return registered;
}
