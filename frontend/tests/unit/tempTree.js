/**
 * @fileoverview Test helper that creates temporary directory trees from a map of files and removes them afterwards.
 */

import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

/** @type {string[]} */
const createdDirectories = [];

/**
 * Creates a temporary directory holding the given files.
 * @param {Record<string, string>} [files] - File contents keyed by path relative to the new directory.
 * @returns {Promise<string>} Absolute path of the new directory.
 */
export async function createTempTree(files = {}) {
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), "war-room-fixture-")));
  createdDirectories.push(root);
  for (const [relativePath, content] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(root, relativePath)), { recursive: true });
    await writeFile(path.join(root, relativePath), content);
  }
  return root;
}

/**
 * Removes every directory created by createTempTree.
 * @returns {Promise<void>} Resolves once the directories are gone.
 */
export async function removeTempTrees() {
  await Promise.all(createdDirectories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
}
