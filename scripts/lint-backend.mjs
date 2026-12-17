/**
 * @fileoverview Runs golangci-lint on the backend and end-to-end modules, then audits the baseline of exceptions in
 * `backend/.golangci.yml` so that a stale exception fails the check.
 */

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";
import { findStaleEntries, parseBaseline } from "./go-baseline.mjs";
import { runIfEntryPoint, spawnProcess } from "./main-module.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const modules = ["backend", "e2e"];

/**
 * Writes a configuration to a temporary file.
 * @param {string} text - Configuration text.
 * @returns {{ path: string, remove: () => void }} The file path and a function that deletes it.
 */
function writeTemporaryConfig(text) {
  const directory = mkdtempSync(join(tmpdir(), "war-room-golangci-"));
  const path = join(directory, "golangci.yml");
  writeFileSync(path, text);
  return { path, remove: () => rmSync(directory, { recursive: true, force: true }) };
}

/**
 * Lists the findings of one module when the baseline exceptions are switched off.
 * @param {string} config - Path of the configuration without the baseline.
 * @param {string} module - Directory of the Go module.
 * @param {string} repoRoot - Repository root.
 * @param {import('./main-module.mjs').SpawnFunction} spawn - Process starter.
 * @returns {import('./go-baseline.mjs').Issue[]} The findings.
 * @throws {Error} When golangci-lint does not print a report.
 */
function listUnfilteredIssues(config, module, repoRoot, spawn) {
  const args = ["run", "--config", config, "--output.json.path", "stdout", "--output.text.path", "/dev/null"];
  const result = spawn("golangci-lint", [...args, "--show-stats=false", "./..."], {
    cwd: resolve(repoRoot, module),
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  try {
    return JSON.parse(result.stdout || "").Issues || [];
  } catch {
    throw new Error(`golangci-lint printed no report for ${module} (${result.error?.message || result.stderr})`);
  }
}

/**
 * Checks that every baseline exception still matches a finding.
 * @param {object} deps - Inputs of the check.
 * @param {string} deps.repoRoot - Repository root.
 * @param {import('./main-module.mjs').SpawnFunction} deps.spawn - Process starter.
 * @param {(path: string) => string} deps.readFile - Reads a text file.
 * @param {typeof writeTemporaryConfig} deps.writeConfig - Writes the temporary configuration.
 * @returns {string[]} Messages about stale exceptions; empty when the baseline is exact.
 */
function auditBaseline({ repoRoot, spawn, readFile, writeConfig }) {
  const { entries, withoutBaseline } = parseBaseline(readFile(resolve(repoRoot, "backend/.golangci.yml")));
  if (!entries.length) return [];
  const config = writeConfig(withoutBaseline);
  try {
    const issues = modules.flatMap((module) => listUnfilteredIssues(config.path, module, repoRoot, spawn));
    return findStaleEntries(entries, issues);
  } finally {
    config.remove();
  }
}

/**
 * Lints each Go module with golangci-lint, then checks that the baseline exceptions are not stale.
 * @param {{ repoRoot?: string, spawn?: import('./main-module.mjs').SpawnFunction, log?: (message: string) => void, error?: (message: string) => void, readFile?: (path: string) => string, writeConfig?: typeof writeTemporaryConfig }} [deps] - Overridable inputs and outputs.
 * @returns {number} The process exit code.
 */
export function lintBackend({
  repoRoot = root,
  spawn = spawnProcess,
  log = console.log,
  error = console.error,
  readFile = (path) => readFileSync(path, "utf8"),
  writeConfig = writeTemporaryConfig,
} = {}) {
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
  if (code !== 0) return code;
  log("Checking the baseline exceptions of backend/.golangci.yml");
  try {
    const stale = auditBaseline({ repoRoot, spawn, readFile, writeConfig });
    stale.forEach(error);
    return stale.length ? 1 : 0;
  } catch (failure) {
    error(failure.message);
    return 1;
  }
}

await runIfEntryPoint(import.meta.url, lintBackend);
