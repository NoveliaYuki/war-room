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
 * Lists the quality gates run by the full test command.
 * @param {string} repoRoot - The repository root.
 * @param {string} [platform] - The operating system platform, which selects the npm executable name.
 * @returns {Suite[]} The suites in execution order.
 */
export function createSuites(repoRoot, platform = process.platform) {
  const npm = platform === "win32" ? "npm.cmd" : "npm";
  return [
    {
      name: "Single version source and release bump validation",
      command: process.execPath,
      args: ["scripts/check-version.mjs"],
      cwd: repoRoot,
    },
    {
      name: "Root tooling script tests (90% coverage)",
      command: npm,
      args: ["run", "test:scripts"],
      cwd: repoRoot,
    },
    {
      name: "Frontend dependency vulnerability audit (high severity)",
      command: npm,
      args: ["audit", "--prefix", "frontend", "--audit-level=high"],
      cwd: repoRoot,
    },
    {
      name: "Backend and frontend quality gates",
      command: npm,
      args: ["run", "lint"],
      cwd: repoRoot,
    },
    {
      name: "Static demo package build",
      command: npm,
      args: ["run", "build:demo"],
      cwd: resolve(repoRoot, "frontend"),
    },
    {
      name: "Static demo output and security headers",
      command: process.execPath,
      args: ["frontend/scripts/check-demo-build.mjs"],
      cwd: repoRoot,
    },
    {
      name: "Backend unit tests (95% statement coverage)",
      command: process.execPath,
      args: ["scripts/test-backend-unit.mjs"],
      cwd: repoRoot,
    },
    {
      name: "Frontend unit tests (95% statements, lines, and functions; 90% branches)",
      command: npm,
      args: ["run", "test:unit"],
      cwd: resolve(repoRoot, "frontend"),
    },
    {
      name: "Backend integration tests",
      command: "go",
      args: ["test", "-count=1", "./tests/integration/..."],
      cwd: resolve(repoRoot, "backend"),
    },
    {
      name: "Playwright browser tests",
      command: "go",
      args: ["test", "-count=1", "./tests/..."],
      cwd: resolve(repoRoot, "e2e"),
    },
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
