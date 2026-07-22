import { expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const ROOT = resolve(import.meta.dir, "..");

function runModule(source, env = {}) {
  return Bun.spawnSync({
    cmd: [process.execPath, "-e", source],
    cwd: ROOT,
    env: { ...process.env, ...env },
    stdout: "pipe",
    stderr: "pipe",
  });
}

test("runtime: auto_start false connects only and never launches containers", () => {
  const dir = mkdtempSync(join(tmpdir(), "hlx-no-autostart-"));
  const runtime = join(dir, "fake-runtime");
  mkdirSync(join(dir, "repo", "infra", "docker"), { recursive: true });
  writeFileSync(join(dir, "repo", "infra", "docker", "docker-compose.yml"), "services: {}\n");
  writeFileSync(
    runtime,
    `#!/bin/sh\ncase "$1" in\n  version) echo '1.0'; exit 0 ;;\n  *) echo 'compose must not run' >&2; exit 42 ;;\nesac\n`,
  );
  chmodSync(runtime, 0o700);

  try {
    const result = runModule(
      `
        const { createState } = await import("./src/state.ts");
        const { ensureStack } = await import("./src/runtime.ts");
        const state = createState();
        await ensureStack(state, undefined, "tool");
        console.log(JSON.stringify({ phase: state.phase, lastError: state.lastError }));
      `,
      {
        OMP_HEADLESSX_AUTO_START: "false",
        OMP_HEADLESSX_URL: "http://127.0.0.1:1",
        OMP_HEADLESSX_DOCKER: runtime,
        OMP_HEADLESSX_DIR: dir,
      },
    );

    expect(result.exitCode).toBe(0);
    const state = JSON.parse(result.stdout.toString().trim());
    expect(state.phase).toBe("error");
    expect(state.lastError).toContain("automatic startup is disabled");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("docker: compose commands isolate project, volumes, and explicit container names", () => {
  const dir = mkdtempSync(join(tmpdir(), "hlx-docker-contract-"));
  const runtime = join(dir, "fake-runtime");
  const capture = join(dir, "args.txt");
  const composeDir = join(dir, "repo", "infra", "docker");
  const composeFile = join(composeDir, "docker-compose.yml");
  const overrideFile = join(dir, "docker.override.yml");
  mkdirSync(composeDir, { recursive: true });
  writeFileSync(
    composeFile,
    [
      "services:",
      "  postgres:",
      "    image: postgres:15-alpine",
      "    container_name: headlessx-postgres",
      "  api:",
      "    image: headlessx-api",
      "    container_name: headlessx-api",
      "",
    ].join("\n"),
  );
  writeFileSync(
    runtime,
    `#!/bin/sh\nprintf '%s\\n' "$@" > "$OMP_HEADLESSX_TEST_CAPTURE"\ncase "$1" in\n  --version) echo 'fake 1.0' ;;\n  version) echo '1.0' ;;\nesac\n`,
  );
  chmodSync(runtime, 0o700);

  try {
    const result = runModule(
      `
        const { composeUp, writeComposeOverride } = await import("./src/docker.ts");
        writeComposeOverride();
        const composeResult = await composeUp(1000);
        console.log(JSON.stringify(composeResult));
      `,
      {
        OMP_HEADLESSX_DOCKER: runtime,
        OMP_HEADLESSX_TEST_CAPTURE: capture,
        OMP_HEADLESSX_DIR: dir,
      },
    );

    expect(result.exitCode).toBe(0);
    const composeResult = JSON.parse(result.stdout.toString().trim());
    expect(composeResult).toMatchObject({ ok: true });
    const args = readFileSync(capture, "utf8").trim().split("\n");
    const projectFlag = args.indexOf("--project-name");
    expect(projectFlag).toBeGreaterThan(-1);
    expect(args[projectFlag + 1]).toBe("omp-headlessx");
    const composeFiles = args.flatMap((arg, index) => (arg === "-f" ? [args[index + 1]] : []));
    expect(composeFiles).toEqual([composeFile, overrideFile]);
    expect(readFileSync(overrideFile, "utf8")).toBe(
      [
        "services:",
        "  postgres:",
        "    container_name: omp-headlessx-postgres",
        "  api:",
        "    container_name: omp-headlessx-api",
        "",
      ].join("\n"),
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
test("secrets: existing compose encryption key is migrated without rotation", () => {
  const dir = mkdtempSync(join(tmpdir(), "hlx-secrets-contract-"));
  const existing = "ab".repeat(32);
  writeFileSync(join(dir, "docker.env"), `CREDENTIAL_ENCRYPTION_KEY=${existing}\n`);

  try {
    const result = runModule(
      `
        const { ensureBaseSecrets, loadSecrets } = await import("./src/secrets.ts");
        const migrated = ensureBaseSecrets();
        console.log(JSON.stringify({
          migrated: migrated.credentialEncryptionKey,
          persisted: loadSecrets().credentialEncryptionKey,
        }));
      `,
      { OMP_HEADLESSX_DIR: dir },
    );

    expect(result.exitCode).toBe(0);
    expect(JSON.parse(result.stdout.toString().trim())).toEqual({
      migrated: existing,
      persisted: existing,
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
