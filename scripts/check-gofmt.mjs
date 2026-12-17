/** @fileoverview Fails when any Go file of the backend or end-to-end module is not formatted as gofmt prints it. */

import { fileURLToPath } from "node:url";
import { dirname, relative, resolve } from "node:path";
import { collectModuleGoFiles } from "./go-files.mjs";
import { runIfEntryPoint, spawnProcess } from "./main-module.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/**
 * Checks that every Go file of the application and Playwright modules is gofmt-clean.
 * @param {{ repoRoot?: string, spawn?: import('./main-module.mjs').SpawnFunction, log?: (message: string) => void, error?: (message: string) => void, writeError?: (text: string) => void }} [deps] - Overridable inputs and outputs.
 * @returns {Promise<number>} The process exit code.
 */
export async function checkGofmt({
  repoRoot = root,
  spawn = spawnProcess,
  log = console.log,
  error = console.error,
  writeError = (text) => process.stderr.write(text),
} = {}) {
  const sourceFiles = await collectModuleGoFiles(repoRoot);
  const result = spawn("gofmt", ["-l", ...sourceFiles], {
    cwd: repoRoot,
    encoding: "utf8",
  });

  if (result.error) {
    error(`Could not start gofmt: ${result.error.message}`);
    return 1;
  }
  if (result.status !== 0) {
    writeError(result.stderr);
    return result.status ?? 1;
  }
  if (result.stdout.trim()) {
    const files = result.stdout
      .trim()
      .split("\n")
      .map((file) => relative(repoRoot, file));
    error(`Go files require gofmt:\n${files.join("\n")}`);
    return 1;
  }
  log(`gofmt passed for ${sourceFiles.length} Go files.`);
  return 0;
}

await runIfEntryPoint(import.meta.url, checkGofmt);
