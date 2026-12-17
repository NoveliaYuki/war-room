/** @fileoverview Lets a script run its main function only when it is started directly, not when a test imports it. */

import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";

/**
 * Resolves a script path to the file URL Node reports as `import.meta.url` for that module.
 * @param {string} entryPath - Script path as given on the command line.
 * @returns {string} The file URL of the real path, or of the plain path when it cannot be resolved.
 */
function entryUrl(entryPath) {
  try {
    return pathToFileURL(realpathSync(entryPath)).href;
  } catch {
    return pathToFileURL(entryPath).href;
  }
}

/**
 * Runs a script's main function only when its module is the process entry point.
 * Importing the module from a test or another script does not run it.
 * @template T
 * @param {string} moduleUrl - The `import.meta.url` of the calling module.
 * @param {() => T} main - Function to run as the entry point.
 * @param {string | undefined} [entryPath] - Entry script path; defaults to the process argument.
 * @returns {T | undefined} The main function result, or undefined when not the entry point.
 */
export function runIfEntryPoint(moduleUrl, main, entryPath = process.argv[1]) {
  if (!entryPath || entryUrl(entryPath) !== moduleUrl) return undefined;
  return main();
}
