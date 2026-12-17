/** @fileoverview Tests for the Go file search against temporary repositories. */

import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import test from "node:test";
import { collectGoFiles, collectModuleGoFiles } from "./go-files.mjs";

/**
 * Creates a repository with the given empty files.
 * @param {import('node:test').TestContext} t - The test context that removes the repository.
 * @param {string[]} files - Relative file paths to create.
 * @returns {string} The repository root.
 */
function createRepository(t, files) {
  const repoRoot = mkdtempSync(join(tmpdir(), "war-room-go-files-"));
  t.after(() => rmSync(repoRoot, { recursive: true, force: true }));
  for (const file of files) {
    mkdirSync(join(repoRoot, file, ".."), { recursive: true });
    writeFileSync(join(repoRoot, file), "");
  }
  return repoRoot;
}

test("collects Go files from nested directories and skips other files", async (t) => {
  const repoRoot = createRepository(t, ["main.go", "pkg/util/helper.go", "pkg/readme.md", "pkg/gofile.txt"]);

  const files = (await collectGoFiles(repoRoot)).map((file) => relative(repoRoot, file)).sort();

  assert.deepEqual(files, ["main.go", "pkg/util/helper.go"]);
});

test("descends into a directory whose name ends in .go instead of listing it", async (t) => {
  const repoRoot = createRepository(t, ["odd.go/inner.go"]);

  const files = (await collectGoFiles(repoRoot)).map((file) => relative(repoRoot, file));

  assert.deepEqual(files, ["odd.go/inner.go"]);
});

test("collects only the backend and e2e modules", async (t) => {
  const repoRoot = createRepository(t, [
    "backend/cmd/main.go",
    "e2e/tests/page_test.go",
    "frontend/tool.go",
    "scripts/other.go",
  ]);

  const files = (await collectModuleGoFiles(repoRoot)).map((file) => relative(repoRoot, file)).sort();

  assert.deepEqual(files, ["backend/cmd/main.go", "e2e/tests/page_test.go"]);
});

test("fails when a module directory is missing", async (t) => {
  const repoRoot = createRepository(t, ["backend/main.go"]);

  await assert.rejects(collectModuleGoFiles(repoRoot), { code: "ENOENT" });
});
