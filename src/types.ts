export type RuntimePhase = "idle" | "starting" | "ready" | "stopping" | "error";

export interface HeadlessxSecrets {
  apiKey?: string;
  apiKeyName?: string;
  dashboardInternalKey?: string;
  postgresPassword?: string;
  credentialEncryptionKey?: string;
  updatedAt?: string;
}

export interface HeadlessxPersistedState {
  lastUsedAt?: number;
  lastStartedAt?: number;
  lastStoppedAt?: number;
  lastError?: string;
  repoReady?: boolean;
  version?: string;
}

export interface HeadlessxState {
  phase: RuntimePhase;
  enabled: boolean;
  lastUsedAt: number;
  lastStartedAt: number;
  lastStoppedAt: number;
  lastError: string;
  startCount: number;
  stopCount: number;
  toolCalls: number;
  coldStarts: number;
  idleSleeps: number;
  ready: boolean;
  starting: Promise<void> | null;
  stopping: Promise<void> | null;
  idleTimer: NodeJS.Timeout | undefined;
  sessionId: string;
}

export interface HeadlessxCtx {
  hasUI?: boolean;
  ui?: {
    notify?: (message: string, level?: "info" | "warning" | "error") => void;
    setStatus?: (key: string, text: string | undefined) => void;
    setWidget?: (key: string, text: string | undefined) => void;
  };
  sessionManager?: {
    getSessionId?: () => string | undefined;
  };
}

export interface ToolResult {
  content: Array<{ type: "text"; text: string }>;
  details?: unknown;
  isError?: boolean;
}

export interface DockerRunResult {
  ok: boolean;
  code: number;
  stdout: string;
  stderr: string;
}

export type EnsureReason = "tool" | "command" | "manual" | "status";
