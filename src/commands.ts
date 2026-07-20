// /headlessx subcommand definitions and completion.
export interface Subcommand {
  label: string;
  description: string;
}

export const SUBCOMMANDS: readonly Subcommand[] = [
  { label: "status", description: "Show stack phase, health, idle, and container state" },
  { label: "start", description: "Cold-start (or connect to) the HeadlessX stack" },
  { label: "stop", description: "Stop the stack now (manual sleep)" },
  { label: "restart", description: "Stop then start the stack" },
  { label: "logs", description: "Show recent container logs" },
  { label: "config", description: "Show effective configuration" },
  { label: "version", description: "Show plugin version, paths, and running status" },
  { label: "key", description: "Show the masked operator API key state (never the full key)" },
  { label: "update", description: "Pull the pinned HeadlessX repo and rebuild the env file" },
  { label: "on", description: "Enable HeadlessX tools for this session" },
  { label: "off", description: "Disable HeadlessX tools for this session" },
  { label: "help", description: "List all subcommands with descriptions" },
];

export interface CommandCompletion extends Subcommand {
  value: string;
}

export function completeCommand(prefix: unknown): CommandCompletion[] | null {
  const normalized = String(prefix ?? "")
    .trim()
    .toLowerCase();
  const matches = normalized
    ? SUBCOMMANDS.filter((c) => c.label.startsWith(normalized))
    : SUBCOMMANDS;
  return matches.length ? matches.map((c) => ({ ...c, value: c.label })) : null;
}

export function helpLines(): string[] {
  return SUBCOMMANDS.map((c) => `  /headlessx ${c.label} — ${c.description}`);
}
