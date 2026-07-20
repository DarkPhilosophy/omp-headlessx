// Thin HTTP client for the HeadlessX REST API. Every operator tool proxies
// through here with the persisted x-api-key. The MCP endpoint is intentionally
// unused — OMP gets native tools instead.
import { API_URL, apiPath, HEALTH_PATH } from "./config.ts";
import { errorMessage, isRecord } from "./util.ts";

export interface ApiResponse {
  ok: boolean;
  status: number;
  data: unknown;
  error?: string;
}

async function request(
  method: string,
  path: string,
  options: { apiKey?: string; body?: unknown; signal?: AbortSignal; timeoutMs?: number } = {},
): Promise<ApiResponse> {
  const headers: Record<string, string> = { Accept: "application/json" };
  if (options.apiKey) headers["x-api-key"] = options.apiKey;
  if (options.body !== undefined) headers["Content-Type"] = "application/json";
  const signal = options.signal ?? AbortSignal.timeout(options.timeoutMs ?? 30_000);
  try {
    const response = await fetch(apiPath(path), {
      method,
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal,
    });
    const text = await response.text();
    let data: unknown = text;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = { raw: text };
      }
    }
    const error = response.ok
      ? undefined
      : isRecord(data) && isRecord(data.error) && typeof data.error.message === "string"
        ? data.error.message
        : `HTTP ${response.status}`;
    return { ok: response.ok, status: response.status, data, error };
  } catch (error) {
    return { ok: false, status: 0, data: undefined, error: errorMessage(error) };
  }
}

export function getJson(
  path: string,
  apiKey: string,
  signal?: AbortSignal,
  timeoutMs?: number,
): Promise<ApiResponse> {
  return request("GET", path, { apiKey, signal, timeoutMs });
}

export function postJson(
  path: string,
  apiKey: string,
  body: unknown,
  signal?: AbortSignal,
  timeoutMs?: number,
): Promise<ApiResponse> {
  return request("POST", path, { apiKey, body, signal, timeoutMs });
}

export async function isHealthy(apiUrl = API_URL, timeoutMs = 5_000): Promise<boolean> {
  try {
    const response = await fetch(`${apiUrl}${HEALTH_PATH}`, {
      method: "GET",
      signal: AbortSignal.timeout(timeoutMs),
    });
    return response.ok;
  } catch {
    return false;
  }
}

// Bootstrap: create a user API key using the internal dashboard key (allowed
// only for admin key management, never for MCP/operator tool calls).
export async function createApiKey(
  dashboardKey: string,
  name: string,
  timeoutMs = 15_000,
): Promise<string | undefined> {
  const result = await request("POST", "/api/keys", {
    apiKey: dashboardKey,
    body: { name },
    timeoutMs,
  });
  if (result.ok && isRecord(result.data) && typeof result.data.key === "string") {
    return result.data.key;
  }
  return undefined;
}

export async function apiKeyValid(apiKey: string, timeoutMs = 8_000): Promise<boolean> {
  // /api/keys requires a valid (non-internal is fine) key and returns the list.
  const result = await getJson("/api/keys", apiKey, undefined, timeoutMs);
  return result.ok;
}
