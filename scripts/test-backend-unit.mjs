/**
 * @fileoverview Runs the backend Go tests with coverage across every package and fails when the share of covered
 * statements is below the required percentage.
 */

import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { runIfEntryPoint, spawnProcess } from "./main-module.mjs";

/** The minimum share of backend statements that must run, in percent. */
export const requiredCoverage = 95;
const backendDirectory = fileURLToPath(new URL("../backend/", import.meta.url));
const profilePath = fileURLToPath(new URL("../backend/coverage/backend.out", import.meta.url));

/**
 * @typedef {object} CoverageBlock
 * @property {number} statements - Number of statements in the block.
 * @property {number} executions - Total number of times the block ran across all packages.
 */

/**
 * Merges the blocks of a Go cover profile, which repeats a block once per test binary.
 * @param {string} profile - The text of a `go test -coverprofile` file.
 * @returns {Map<string, CoverageBlock>} The blocks keyed by `file:range statements`.
 */
export function parseProfile(profile) {
  /** @type {Map<string, CoverageBlock>} */
  const blocks = new Map();
  for (const line of profile.split("\n").slice(1)) {
    const fields = line.trim().split(" ");
    if (fields.length !== 3) continue;
    const key = `${fields[0]} ${fields[1]}`;
    const block = blocks.get(key) || { statements: Number(fields[1]), executions: 0 };
    block.executions += Number(fields[2]);
    blocks.set(key, block);
  }
  return blocks;
}

/**
 * Computes the share of statements that ran at least once.
 * @param {Map<string, CoverageBlock>} blocks - The merged profile blocks.
 * @returns {number} The percentage, 100 when the profile has no statements.
 */
export function statementCoverage(blocks) {
  let statements = 0;
  let covered = 0;
  for (const block of blocks.values()) {
    statements += block.statements;
    if (block.executions > 0) covered += block.statements;
  }
  return statements === 0 ? 100 : (covered / statements) * 100;
}

/**
 * Reads the Go build cache directory the caller already configured.
 * @returns {string | undefined} The directory, or undefined when none is set.
 */
function configuredGoCache() {
  return process.env.GOCACHE;
}

/**
 * Sets or clears the Go build cache directory for the child processes.
 * @param {string | undefined} directory - The cache directory, or undefined to clear it.
 */
function assignGoCache(directory) {
  if (directory === undefined) delete process.env.GOCACHE;
  else process.env.GOCACHE = directory;
}

/**
 * @typedef {object} BackendCoverageFiles
 * @property {(path: string, options: { recursive: boolean }) => unknown} mkdirSync - Creates a directory tree.
 * @property {(prefix: string) => string} mkdtempSync - Creates a uniquely named temporary directory.
 * @property {(path: string, encoding: 'utf8') => string} readFileSync - Reads a text file.
 * @property {(path: string, options: { recursive: boolean, force: boolean }) => void} rmSync - Removes a directory tree.
 */

/**
 * @typedef {object} BackendCoverageDeps
 * @property {import('./main-module.mjs').SpawnFunction} [spawn] - Starts the Go tool.
 * @property {BackendCoverageFiles} [fs] - File system access.
 * @property {(message: string) => void} [log] - Receives report lines.
 * @property {(message: string) => void} [error] - Receives failure messages.
 * @property {() => string | undefined} [getGoCache] - Reads the Go build cache the caller configured.
 * @property {(directory: string | undefined) => void} [setGoCache] - Sets or clears the Go build cache.
 * @property {string} [tempRoot] - Directory that holds the temporary Go build cache.
 * @property {string} [backend] - The backend module directory.
 * @property {string} [profile] - Where the cover profile is written.
 */

/**
 * Runs every backend package once with the whole module counted as coverage target and
 * checks the merged statement coverage against the floor.
 * @param {BackendCoverageDeps} [deps] - Overridable inputs and outputs.
 * @returns {number} The process exit code.
 */
export function runBackendCoverage({
  spawn = spawnProcess,
  fs = { mkdirSync, mkdtempSync, readFileSync, rmSync },
  log = console.log,
  error = console.error,
  getGoCache = configuredGoCache,
  setGoCache = assignGoCache,
  tempRoot = tmpdir(),
  backend = backendDirectory,
  profile = profilePath,
} = {}) {
  const goCacheDirectory = fs.mkdtempSync(join(tempRoot, "war-room-coverage-"));
  const ownsGoCache = !getGoCache();
  if (ownsGoCache) setGoCache(goCacheDirectory);
  try {
    fs.mkdirSync(dirname(profile), { recursive: true });
    // One run over every package, including ./cmd/... and the in-process
    // integration tests, with every package counted as a coverage target.
    const run = spawn("go", ["test", "-count=1", "-coverpkg=./...", `-coverprofile=${profile}`, "./..."], {
      cwd: backend,
      stdio: "inherit",
    });
    if (run.error) {
      error(`Could not start the Go tests: ${run.error.message}`);
      return 1;
    }
    if (run.status !== 0) {
      error(`Go tests failed with exit code ${run.status}.`);
      return 1;
    }

    let blocks;
    try {
      blocks = parseProfile(fs.readFileSync(profile, "utf8"));
    } catch (cause) {
      error(`Could not read the coverage profile ${profile}: ${/** @type {Error} */ (cause).message}`);
      return 1;
    }

    const coverage = statementCoverage(blocks);
    log(`Backend statement coverage: ${coverage.toFixed(4)}% (required: ${requiredCoverage}%)`);
    if (coverage >= requiredCoverage) return 0;
    const uncovered = [...blocks.entries()]
      .filter(([, block]) => block.executions === 0)
      .map(([key]) => key)
      .sort()
      .slice(0, 30);
    log(`First uncovered backend blocks:\n${uncovered.join("\n")}`);
    return 1;
  } finally {
    if (ownsGoCache) setGoCache(undefined);
    fs.rmSync(goCacheDirectory, { recursive: true, force: true });
  }
}

await runIfEntryPoint(import.meta.url, runBackendCoverage);
