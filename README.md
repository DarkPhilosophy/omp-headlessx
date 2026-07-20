# omp-headlessx

**omp-headlessx** integrates the self-hosted [HeadlessX](https://github.com/saifyxpro/HeadlessX) scraping/agent platform into [OMP (Oh My Pi)](https://github.com/can1357/oh-my-pi) as a native plugin. It owns the full Docker lifecycle, manages the API key automatically, and registers every HeadlessX operator as a native `headlessx_*` tool.

The stack is **idle by default**: nothing runs until a tool (or `/headlessx start`) is invoked. After a configurable idle window with no use, the stack **auto-sleeps** to reclaim resources.

## How it works

```mermaid
flowchart LR
    OMP[OMP session] -->|first headlessx_* tool call| PLUGIN[omp-headlessx]
    PLUGIN -->|cold start| DOCKER["docker compose<br/>api+queue+db+redis+browser"]
    PLUGIN -->|x-api-key| API["HeadlessX API<br/>127.0.0.1:38473"]
    API --> PLUGIN
    PLUGIN -->|idle TTL elapsed| SLEEP[compose down]
```

- **Idle by default** — the plugin never starts anything on session start. The first operator tool call (or `/headlessx start`) triggers a lazy cold start: clone the pinned repo, generate secrets + the compose env file, `docker compose up -d`, and wait for `/api/health`.
- **Auto-sleep** — every tool call bumps a last-used timestamp and re-arms an idle timer. When the window (default 15m) elapses with no activity, the plugin runs `docker compose down` to free CPU/RAM. The next tool call cold-starts again.
- **Auto API key** — on first use the plugin bootstraps an operator key via the internal dashboard key, then persists it to `~/.omp/agent/headlessx/secrets.json` (mode `0600`). The internal dashboard key is only ever used for key management, never for operator calls (HeadlessX forbids it for MCP/operators).
- **Native tools** — all operators are exposed as OMP tools with the upstream names (`headlessx_website_get_markdown`, `headlessx_google_ai_search`, `headlessx_tavily_search`, `headlessx_exa_search`, `headlessx_youtube_*`, `headlessx_job_*`, …). No MCP server wiring in `mcp.json`.

## Requirements

- A working container engine with Compose v2. The plugin **auto-detects** it: a running **Docker daemon** if present, otherwise **Podman** (rootless is fine — Bazzite/atomic distros ship the `docker` CLI without a daemon, and Podman runs the same compose file). Pin the choice with `docker_bin` / `OMP_HEADLESSX_DOCKER` if needed.
- ~8 GB RAM for the full stack (api + worker + postgres + redis + html-to-md + browser).
- `git` on PATH for the first-run repo clone.

## Install (development / checkout)

```bash
git clone https://github.com/DarkPhilosophy/omp-headlessx.git
cd omp-headlessx
bun install
omp plugin link .
```

Then, in OMP:

```text
/headlessx status      # nothing running yet — idle by default
/headlessx start       # cold-start the stack (first run clones + builds; slow)
/headlessx stop        # sleep now
```

Or just call any `headlessx_*` tool — the stack cold-starts on demand.

## Commands

| Command | Purpose |
| --- | --- |
| `/headlessx status` | Stack phase, health, idle state, containers |
| `/headlessx start` | Cold-start (or connect to) the stack |
| `/headlessx stop` | Stop the stack now (manual sleep) |
| `/headlessx restart` | Stop then start |
| `/headlessx logs [N]` | Recent container logs (default 100 lines) |
| `/headlessx config` | Effective configuration |
| `/headlessx version` | Plugin version, paths, running status |
| `/headlessx key` | Masked operator API key state (never the full key) |
| `/headlessx update` | Pull the pinned repo + refresh env on next start |
| `/headlessx on` / `off` | Enable/disable tools for this session |
| `/headlessx help` | List subcommands |

## Configuration

`~/.omp/agent/headlessx.yml` (or `OMP_HEADLESSX_*` env, env wins):

```yaml
enabled: true
auto_start: true
auto_sleep: true
idle_ttl_ms: 900000        # 15m idle → auto-sleep
ready_timeout_ms: 180000
tool_timeout_ms: 120000
api_url: http://127.0.0.1:38473
api_port: 38473
compose_profiles: all      # upstream requires "all"; partial profiles are invalid
repo_url: https://github.com/saifyxpro/HeadlessX.git
repo_ref: main
docker_bin: docker         # omit to auto-detect (docker daemon → else podman)
include_youtube: true
include_optional_ai: true  # Tavily/Exa tools (need provider keys in the stack)
```

Optional provider keys for Tavily/Exa are read from `OMP_HEADLESSX_TAVILY_KEY` / `OMP_HEADLESSX_EXA_KEY` at env-file generation time.

## Data layout

```
~/.omp/agent/headlessx/
  docker.env       # generated compose env (0600) — contains secrets
  secrets.json     # operator + dashboard keys, postgres password (0600)
  state.json       # last-used / last-error markers
  repo/            # pinned HeadlessX checkout used for compose
```

## Notes

- **Google AI Search** needs a one-time cookie bootstrap in the HeadlessX dashboard playground before it returns results; the tool surfaces a clear hint otherwise.
- The plugin **complements** OMP's built-in `browser` / `read` / `web_search` — use it for stealth/anti-bot scraping, SERP, and operator workflows, not as a replacement.
- The stack is a shared local daemon; the plugin never tears it down on session exit, only on idle auto-sleep or explicit `/headlessx stop`.

## License

[GPL-3.0-or-later](LICENSE). HeadlessX itself is MIT-licensed.
