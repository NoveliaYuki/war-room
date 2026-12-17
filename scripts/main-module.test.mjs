/** @fileoverview Tests for the entry point guard that the root scripts share. */

import assert from "node:assert/strict";
import { mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { runIfEntryPoint } from "./main-module.mjs";

/**
 * Creates a script file in a temporary directory.
 * @param {import('node:test').TestContext} t - The test context that removes the directory.
 * @returns {{ directory: string, path: string }} The real path of the directory and of the script.
 */
function createScript(t) {
  const directory = realpathSync(mkdtempSync(join(tmpdir(), "war-room-entry-")));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const path = join(directory, "tool.mjs");
  writeFileSync(path, "");
  return { directory, path };
}

test("runs the entry point and stores its exit code when the module is the entry file", async (t) => {
  const { path } = createScript(t);
  const codes = [];

  const ran = await runIfEntryPoint(pathToFileURL(path).href, () => 7, {
    entryPath: path,
    setExitCode: (code) => codes.push(code),
  });

  assert.equal(ran, true);
  assert.deepEqual(codes, [7]);
});

test("waits for an asynchronous entry point before storing the exit code", async (t) => {
  const { path } = createScript(t);
  const codes = [];

  await runIfEntryPoint(pathToFileURL(path).href, async () => 3, {
    entryPath: path,
    setExitCode: (code) => codes.push(code),
  });

  assert.deepEqual(codes, [3]);
});

test("does not run when another file is the entry file", async (t) => {
  const { path, directory } = createScript(t);
  const other = join(directory, "other.mjs");
  writeFileSync(other, "");
  let called = false;

  const ran = await runIfEntryPoint(
    pathToFileURL(path).href,
    () => {
      called = true;
      return 0;
    },
    { entryPath: other },
  );

  assert.equal(ran, false);
  assert.equal(called, false);
});

test("does not run when the process has no entry file", async (t) => {
  const { path } = createScript(t);

  assert.equal(await runIfEntryPoint(pathToFileURL(path).href, () => 0, { entryPath: "" }), false);
});

test("recognises the entry file when it is reached through a symbolic link", async (t) => {
  const { path, directory } = createScript(t);
  const link = join(directory, "link.mjs");
  symlinkSync(path, link);
  const codes = [];

  const ran = await runIfEntryPoint(pathToFileURL(path).href, () => 0, {
    entryPath: link,
    setExitCode: (code) => codes.push(code),
  });

  assert.equal(ran, true);
  assert.deepEqual(codes, [0]);
});
