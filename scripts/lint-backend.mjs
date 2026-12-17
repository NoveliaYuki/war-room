import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { runIfEntryPoint, spawnProcess } from "./main-module.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const modules = ["backend", "e2e"];

/**
 * Lints each Go module with golangci-lint.
 * @param {{ repoRoot?: string, spawn?: import('./main-module.mjs').SpawnFunction, log?: (message: string) => void, error?: (message: string) => void }} [deps] - Overridable inputs and outputs.
 * @returns {number} The process exit code.
 */
export function lintBackend({ repoRoot = root, spawn = spawnProcess, log = console.log, error = console.error } = {}) {
  const config = resolve(repoRoot, "backend/.golangci.yml");
  let code = 0;
  for (const module of modules) {
    log(`Linting Go module: ${module}`);
    const result = spawn("golangci-lint", ["run", "--config", config, "./..."], {
      cwd: resolve(repoRoot, module),
      stdio: "inherit",
    });

    if (result.error) {
      error(`Could not start golangci-lint for ${module}: ${result.error.message}`);
      code = 1;
    } else if (result.status !== 0) {
      code = result.status ?? 1;
    }
  }
  return code;
}

await runIfEntryPoint(import.meta.url, lintBackend);
