import { chmodSync, readdirSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const require = createRequire(join(root, "package.json"));

function ensureSpawnHelper(dir) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      ensureSpawnHelper(path);
    } else if (name === "spawn-helper") {
      chmodSync(path, 0o755);
    }
  }
}

try {
  const ptyMain = require.resolve("node-pty");
  ensureSpawnHelper(join(ptyMain, "..", "..", "prebuilds"));
} catch {
  // node-pty is optional at install time; the console reports a clear error if it is missing.
}
