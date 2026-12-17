/** @fileoverview Tests for listing the files that are linted. */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { listFiles } from "./lint-files.mjs";

/**
 * Creates a directory tree from relative file paths.
 * @param {import("node:test").TestContext} t - Test context that removes the tree afterwards.
 * @param {string[]} files - Relative file paths.
 * @returns {string} The root of the tree.
 */
function createTree(t, files) {
  const root = mkdtempSync(join(tmpdir(), "war-room-lint-files-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const file of files) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), "");
  }
  return root;
}

test("lists the files Git reports, sorted, without deleted files and generated directories", (t) => {
  const root = createTree(t, [
    "b.js",
    "a.js",
    "frontend/node_modules/x.js",
    "data/private.json",
    "backend/data/db.json",
  ]);
  const calls = [];
  const spawn = (command, args, options) => {
    calls.push({ command, args, cwd: options.cwd });
    const names = [
      "b.js",
      "a.js",
      "deleted.js",
      "frontend/node_modules/x.js",
      "data/private.json",
      "backend/data/db.json",
    ];
    return { status: 0, stdout: `${names.join("\0")}\0` };
  };

  assert.deepEqual(listFiles(root, { spawn }), ["a.js", "b.js"]);
  assert.deepEqual(calls, [
    { command: "git", args: ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], cwd: root },
  ]);
});

test("walks the directory tree when the directory is not a Git checkout", (t) => {
  const root = createTree(t, [
    "package.json",
    "frontend/index.html",
    "frontend/node_modules/pkg/index.js",
    "frontend/coverage/lcov.info",
    "backend/data/db.json",
    "backend/main.go",
    "data/jobs.json",
    ".git/config",
  ]);

  assert.deepEqual(listFiles(root, { spawn: () => ({ status: 128, stdout: "" }) }), [
    "backend/main.go",
    "frontend/index.html",
    "package.json",
  ]);
});

test("walks the directory tree when Git cannot be started", (t) => {
  const root = createTree(t, ["a.yml"]);

  assert.deepEqual(listFiles(root, { spawn: () => ({ error: new Error("spawn git ENOENT") }) }), ["a.yml"]);
});
