/** @fileoverview Shared process helpers for the root scripts: the process starter and the entry point guard that sets the exit code. */

import { spawnSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";

/**
 * @typedef {(command: string, args: string[], options: object) => { status?: number | null, error?: Error, stdout?: string, stderr?: string }} SpawnFunction
 * A synchronous process starter with the result fields the scripts read.
 */

/**
 * The real process starter; the scripts that pass `encoding: 'utf8'` receive text output.
 * @type {SpawnFunction}
 */
export const spawnProcess = /** @type {any} */ (spawnSync);

/**
 * Stores an exit code on the current process.
 * @param {number} code - The exit code to report when the process ends.
 */
function assignExitCode(code) {
  process.exitCode = code;
}

/**
 * Runs a script's entry point only when that script is the process entry file.
 * @param {string} moduleUrl - The `import.meta.url` of the calling script.
 * @param {() => number | Promise<number>} run - Entry point that returns the exit code.
 * @param {{ entryPath?: string, setExitCode?: (code: number) => void }} [options] - Test overrides.
 * @returns {Promise<boolean>} Whether the entry point ran.
 */
export async function runIfEntryPoint(moduleUrl, run, options = {}) {
  const { entryPath = process.argv[1], setExitCode = assignExitCode } = options;
  if (!entryPath || pathToFileURL(realpathSync(entryPath)).href !== moduleUrl) return false;
  setExitCode(await run());
  return true;
}
