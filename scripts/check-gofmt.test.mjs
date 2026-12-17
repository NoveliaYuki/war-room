/** @fileoverview Tests for the gofmt check, which runs against a fake gofmt. */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { checkGofmt } from "./check-gofmt.mjs";
import { createToolSandbox } from "./testing/fake-tools.mjs";

const script = join(import.meta.dirname, "check-gofmt.mjs");
const repositoryRoot = join(import.meta.dirname, "..");

/**
 * Creates a repository with two Go files and one unrelated file.
 * @param {import('node:test').TestContext} t - The test context that removes the repository.
 * @returns {string} The repository root.
 */
function createRepository(t) {
  const repoRoot = mkdtempSync(join(tmpdir(), "war-room-gofmt-"));
  t.after(() => rmSync(repoRoot, { recursive: true, force: true }));
  mkdirSync(join(repoRoot, "backend/cmd"), { recursive: true });
  mkdirSync(join(repoRoot, "e2e"));
  writeFileSync(join(repoRoot, "backend/cmd/main.go"), "");
  writeFileSync(join(repoRoot, "e2e/page.go"), "");
  writeFileSync(join(repoRoot, "backend/notes.txt"), "");
  return repoRoot;
}

/**
 * Runs the check with a fake gofmt that returns the given result and records its call.
 * @param {import('node:test').TestContext} t - The test context that removes the repository.
 * @param {object} result - The fake process result.
 * @returns {Promise<Record<string, any>>} The repository root, the calls, the exit code, and the output.
 */
async function run(t, result) {
  const repoRoot = createRepository(t);
  const calls = [];
  const output = { log: [], error: [], stderr: [] };
  const code = await checkGofmt({
    repoRoot,
    spawn: (command, args, options) => {
      calls.push({ command, args, options });
      return result;
    },
    log: (message) => output.log.push(message),
    error: (message) => output.error.push(message),
    writeError: (text) => output.stderr.push(text),
  });
  return { repoRoot, calls, code, ...output };
}

test("passes every Go file of both modules to gofmt in list mode", async (t) => {
  const { repoRoot, calls } = await run(t, { status: 0, stdout: "" });

  assert.equal(calls.length, 1);
  assert.equal(calls[0].command, "gofmt");
  assert.deepEqual(calls[0].args.slice(0, 1), ["-l"]);
  assert.deepEqual(calls[0].args.slice(1).sort(), [
    join(repoRoot, "backend/cmd/main.go"),
    join(repoRoot, "e2e/page.go"),
  ]);
  assert.equal(calls[0].options.cwd, repoRoot);
});

test("reports success with the number of checked files", async (t) => {
  const result = await run(t, { status: 0, stdout: "  \n" });

  assert.equal(result.code, 0);
  assert.deepEqual(result.log, ["gofmt passed for 2 Go files."]);
  assert.deepEqual(result.error, []);
});

test("lists unformatted files relative to the repository and fails", async (t) => {
  const repoRoot = createRepository(t);
  const unformatted = `${join(repoRoot, "backend/cmd/main.go")}\n${join(repoRoot, "e2e/page.go")}\n`;
  const errors = [];

  const code = await checkGofmt({
    repoRoot,
    spawn: () => ({ status: 0, stdout: unformatted }),
    log: () => assert.fail("must not report success"),
    error: (message) => errors.push(message),
  });

  assert.equal(code, 1);
  assert.deepEqual(errors, ["Go files require gofmt:\nbackend/cmd/main.go\ne2e/page.go"]);
});

test("forwards the gofmt failure status and its diagnostics", async (t) => {
  const result = await run(t, { status: 2, stdout: "", stderr: "main.go:1:1: expected declaration\n" });

  assert.equal(result.code, 2);
  assert.deepEqual(result.stderr, ["main.go:1:1: expected declaration\n"]);
  assert.deepEqual(result.log, []);
});

test("fails with 1 when gofmt was stopped by a signal", async (t) => {
  const result = await run(t, { status: null, stdout: "", stderr: "" });

  assert.equal(result.code, 1);
});

test("reports a gofmt that cannot be started", async (t) => {
  const result = await run(t, { error: new Error("spawn gofmt ENOENT"), status: null });

  assert.equal(result.code, 1);
  assert.deepEqual(result.error, ["Could not start gofmt: spawn gofmt ENOENT"]);
});

test("the command line succeeds when the gofmt on PATH lists nothing", (t) => {
  const sandbox = createToolSandbox();
  t.after(sandbox.cleanup);
  sandbox.install("gofmt");

  const result = spawnSync(process.execPath, [script], { encoding: "utf8", env: sandbox.env });

  assert.equal(result.status, 0);
  const [call] = sandbox.calls("gofmt");
  assert.equal(call[0], "-l");
  assert.match(result.stdout, new RegExp(`^gofmt passed for ${call.length - 1} Go files\\.\\n$`));
  assert.ok(call.slice(1).every((file) => file.startsWith(repositoryRoot) && file.endsWith(".go")));
});

test("the command line fails and names a file that gofmt lists", (t) => {
  const sandbox = createToolSandbox();
  t.after(sandbox.cleanup);
  sandbox.install("gofmt", { stdout: `${join(repositoryRoot, "backend/main.go")}\n` });

  const result = spawnSync(process.execPath, [script], { encoding: "utf8", env: sandbox.env });

  assert.equal(result.status, 1);
  assert.equal(result.stderr, "Go files require gofmt:\nbackend/main.go\n");
});

test("the command line forwards the gofmt failure status and diagnostics", (t) => {
  const sandbox = createToolSandbox();
  t.after(sandbox.cleanup);
  sandbox.install("gofmt", { exitCodes: [2], stderr: "syntax error\n" });

  const result = spawnSync(process.execPath, [script], { encoding: "utf8", env: sandbox.env });

  assert.equal(result.status, 2);
  assert.equal(result.stderr, "syntax error\n");
});
