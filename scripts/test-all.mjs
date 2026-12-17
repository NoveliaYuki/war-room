/** @fileoverview Runs every quality gate and test suite in order: `npm test`. */

import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { runIfEntryPoint, spawnProcess } from "./main-module.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/**
 * @typedef {object} Suite
 * @property {string} name - Heading printed before the suite runs.
 * @property {string} command - Executable to start.
 * @property {string[]} args - Arguments passed to the executable.
 * @property {string} cwd - Working directory of the suite.
 */

/**
 * Describes one quality gate.
 * @param {string} name - Heading printed before the suite runs.
 * @param {string} command - Executable to start.
 * @param {string[]} args - Arguments passed to the executable.
 * @param {string} cwd - Working directory of the suite.
 * @returns {Suite} The suite.
 */
function suite(name, command, args, cwd) {
  return { name, command, args, cwd };
}

/**
 * Lists the quality gates run by the full test command.
 * @param {string} repoRoot - The repository root.
 * @param {string} [platform] - The operating system platform, which selects the npm executable name.
 * @returns {Suite[]} The suites in execution order.
 */
export function createSuites(repoRoot, platform = process.platform) {
  const npm = platform === "win32" ? "npm.cmd" : "npm";
  const node = process.execPath;
  const frontend = resolve(repoRoot, "frontend");
  const backend = resolve(repoRoot, "backend");
  const e2e = resolve(repoRoot, "e2e");
  return [
    suite("Single version source and release bump validation", node, ["scripts/check-version.mjs"], repoRoot),
    suite("Root tooling script tests (90% coverage)", npm, ["run", "test:scripts"], repoRoot),
    suite(
      "Frontend dependency vulnerability audit (high severity)",
      npm,
      ["audit", "--prefix", "frontend", "--audit-level=high"],
      repoRoot,
    ),
    suite("Backend and frontend quality gates", npm, ["run", "lint"], repoRoot),
    suite("Static demo package build", npm, ["run", "build:demo"], frontend),
    suite("Static demo output and security headers", node, ["frontend/scripts/check-demo-build.mjs"], repoRoot),
    suite("Backend unit tests (95% statement coverage)", node, ["scripts/test-backend-unit.mjs"], repoRoot),
    suite(
      "Frontend unit tests (95% statements, lines, and functions; 90% branches)",
      npm,
      ["run", "test:unit"],
      frontend,
    ),
    suite("Backend integration tests", "go", ["test", "-count=1", "./tests/integration/..."], backend),
    suite("Playwright browser tests", "go", ["test", "-count=1", "./tests/..."], e2e),
  ];
}

/**
 * Runs every suite in order and counts the ones that fail.
 * @param {Suite[]} [suites] - The suites to run.
 * @param {{ spawn?: import('./main-module.mjs').SpawnFunction, log?: (message: string) => void }} [deps] - Overridable inputs and outputs.
 * @returns {number} The process exit code.
 */
export function runSuites(suites = createSuites(root), { spawn = spawnProcess, log = console.log } = {}) {
  let failures = 0;
  for (const suite of suites) {
    log(`\n=== ${suite.name} ===`);
    const result = spawn(suite.command, suite.args, {
      cwd: suite.cwd,
      stdio: "inherit",
    });
    if (result.error || result.status !== 0) failures += 1;
  }
  return failures === 0 ? 0 : 1;
}

await runIfEntryPoint(import.meta.url, runSuites);
