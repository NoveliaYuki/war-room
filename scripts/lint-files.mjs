/**
 * @fileoverview Lists the repository files that the lint tools check.
 */
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { spawnProcess } from "./main-module.mjs";

const SKIPPED_NAMES = new Set([
  ".git",
  "node_modules",
  "coverage",
  "dist-demo",
  "test-results",
  "playwright-report",
  ".playwright",
]);
const SKIPPED_PATHS = new Set(["data", "backend/data"]);

/**
 * Returns whether a path is inside a directory that holds generated files, dependencies or local data.
 * @param {string} file - Path relative to the repository root, with forward slashes.
 * @returns {boolean} True when the file is not part of the checked sources.
 */
function isSkipped(file) {
  const parts = file.split("/");
  return (
    parts.some((part) => SKIPPED_NAMES.has(part)) ||
    [...SKIPPED_PATHS].some((path) => file === path || file.startsWith(`${path}/`))
  );
}

/**
 * Lists files with Git: tracked files plus untracked files that are not ignored.
 * @param {string} root - Repository root.
 * @param {import('./main-module.mjs').SpawnFunction} spawn - Process starter.
 * @returns {string[] | undefined} Relative paths, or undefined when `root` is not a Git checkout.
 */
function listWithGit(root, spawn) {
  const result = spawn("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  if (result.error || result.status !== 0 || typeof result.stdout !== "string") return undefined;
  return result.stdout.split("\0").filter((file) => file && existsSync(join(root, file)));
}

/**
 * Lists files by walking the directory tree, for a copy of the repository without Git history.
 * @param {string} root - Repository root.
 * @param {string} [directory] - Directory to read, relative to the root.
 * @returns {string[]} Relative paths.
 */
function listWithWalk(root, directory = "") {
  const files = [];
  for (const entry of readdirSync(join(root, directory), { withFileTypes: true })) {
    const path = directory ? `${directory}/${entry.name}` : entry.name;
    if (isSkipped(path)) continue;
    if (entry.isDirectory()) files.push(...listWithWalk(root, path));
    else if (entry.isFile()) files.push(path);
  }
  return files;
}

/**
 * Lists every checked source file of the repository.
 * @param {string} root - Repository root.
 * @param {{ spawn?: import('./main-module.mjs').SpawnFunction }} [deps] - Overridable process starter.
 * @returns {string[]} Sorted paths relative to the root, with forward slashes.
 */
export function listFiles(root, { spawn = spawnProcess } = {}) {
  const files = listWithGit(root, spawn) ?? listWithWalk(root);
  return files.filter((file) => !isSkipped(file)).sort();
}
