// Automatic API key lifecycle. Resolves a usable hx_ operator key, bootstrapping
// one via the internal dashboard key when needed, and persists it 0600.

import { apiKeyValid, createApiKey } from "./api.ts";
import { API_KEY_NAME } from "./config.ts";
import { ensureBaseSecrets, loadSecrets, saveSecrets } from "./secrets.ts";

export interface ApiKeyResolution {
  apiKey?: string;
  created: boolean;
  error?: string;
}

export async function ensureApiKey(timeoutMs = 15_000): Promise<ApiKeyResolution> {
  const secrets = loadSecrets();
  if (secrets.apiKey && (await apiKeyValid(secrets.apiKey, timeoutMs))) {
    return { apiKey: secrets.apiKey, created: false };
  }

  const base = ensureBaseSecrets();
  if (!base.dashboardInternalKey) {
    return { created: false, error: "missing dashboard internal key for bootstrap" };
  }

  const key = await createApiKey(base.dashboardInternalKey, API_KEY_NAME, timeoutMs);
  if (!key) {
    return { created: false, error: "HeadlessX rejected API key creation" };
  }
  saveSecrets({ ...base, apiKey: key, apiKeyName: API_KEY_NAME });
  return { apiKey: key, created: true };
}
