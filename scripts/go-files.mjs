/** @fileoverview Finds the Go source files of the backend and end-to-end modules for the formatting checks. */

import { readdir } from "node:fs/promises";
import { resolve } from "node:path";

/**
 * Recursively collects Go source files below a directory.
 * @param {string} directory - The directory to scan.
 * @returns {Promise<string[]>} Absolute paths of the `.go` files found.
 */
export async function collectGoFiles(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const nested = await Promise.all(
    entries.map(async (entry) => {
      const entryPath = resolve(directory, entry.name);
      if (entry.isDirectory()) return collectGoFiles(entryPath);
      return entry.isFile() && entry.name.endsWith(".go") ? [entryPath] : [];
    }),
  );
  return nested.flat();
}

/**
 * Collects the Go files of the application and Playwright modules.
 * @param {string} repoRoot - The repository root.
 * @returns {Promise<string[]>} Absolute paths of the Go sources.
 */
export async function collectModuleGoFiles(repoRoot) {
  const perModule = await Promise.all(["backend", "e2e"].map((module) => collectGoFiles(resolve(repoRoot, module))));
  return perModule.flat();
}
