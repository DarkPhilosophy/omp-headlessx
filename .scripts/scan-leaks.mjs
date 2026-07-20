#!/usr/bin/env bun
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const root = new URL("..", import.meta.url).pathname;
const bad = [
  /sk-[A-Za-z0-9]{20,}/,
  /hx_[a-f0-9]{40,}/i,
  /BEGIN (RSA |OPENSSH )?PRIVATE KEY/,
  /api[_-]?key\s*[:=]\s*['"][^'"]{16,}/i,
];
const skip = new Set(["node_modules", ".git", "bun.lock", "LICENSE"]);

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (skip.has(name)) continue;
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) walk(p, out);
    else if (/\.(ts|mjs|js|md|json|yml|yaml)$/.test(name)) out.push(p);
  }
  return out;
}

let failed = false;
for (const file of walk(root)) {
  const text = readFileSync(file, "utf8");
  for (const re of bad) {
    if (re.test(text)) {
      // allow hx_ placeholder patterns in docs/tests
      if (file.includes("tests/") && /hx_test|hx_placeholder|hx_your/.test(text)) continue;
      if (file.endsWith("README.md") && /hx_your|hx_<|hx_\.\.\./.test(text)) continue;
      console.error(`leak-like pattern in ${file}: ${re}`);
      failed = true;
    }
  }
}
if (failed) process.exit(1);
console.log("scan-leaks: ok");
