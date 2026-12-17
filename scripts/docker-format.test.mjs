/** @fileoverview Tests for the Docker-based Go formatter, which runs against a fake docker. */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import test from "node:test";
import { formatScript, runDockerFormat } from "./docker-format.mjs";
import { createToolSandbox } from "./testing/fake-tools.mjs";

const script = join(import.meta.dirname, "docker-format.mjs");

/**
 * Runs the formatter with fake docker results, one per invocation.
 * @param {object[]} results - The fake process results in call order.
 * @returns {{ repoRoot: string, calls: any[], errors: string[], code: number }} The calls, the errors, and the exit code.
 */
function run(results) {
  const repoRoot = "/repo";
  const calls = [];
  const errors = [];
  const code = runDockerFormat({
    repoRoot,
    projectName: "format-test",
    spawn: (command, args, options) => {
      calls.push({ command, args, options });
      return results[calls.length - 1];
    },
    error: (message) => errors.push(message),
  });
  return { repoRoot, calls, errors, code };
}

test("formats both Go modules in the test container with the repository mounted", () => {
  const { repoRoot, calls } = run([{ status: 0 }, { status: 0 }]);

  assert.equal(calls[0].command, "docker");
  assert.deepEqual(calls[0].args, [
    "compose",
    "--profile",
    "test",
    "--project-name",
    "format-test",
    "run",
    "--build",
    "--rm",
    "--no-deps",
    "--volume",
    `${repoRoot}:/workspace`,
    "--workdir",
    "/workspace",
    "test",
    "sh",
    "-c",
    formatScript,
  ]);
  assert.equal(
    formatScript,
    "cd /workspace/backend && golangci-lint fmt --config /workspace/backend/.golangci.yml ./... && " +
      "cd /workspace/e2e && golangci-lint fmt --config /workspace/backend/.golangci.yml ./...",
  );
  assert.equal(calls[0].options.cwd, repoRoot);
});

test("removes the compose project and its volumes after formatting", () => {
  const { calls, code } = run([{ status: 0 }, { status: 0 }]);

  assert.equal(code, 0);
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[1].args, ["compose", "--profile", "test", "--project-name", "format-test", "down", "-v"]);
});

test("forwards the formatter exit status and still cleans up", () => {
  const { calls, code } = run([{ status: 3 }, { status: 0 }]);

  assert.equal(code, 3);
  assert.equal(calls.length, 2);
});

test("fails with 1 when the formatter was stopped by a signal", () => {
  const { code } = run([{ status: null }, { status: 0 }]);

  assert.equal(code, 1);
});

test("reports a Docker that cannot be started", () => {
  const { code, errors } = run([{ error: new Error("spawn docker ENOENT") }, { status: 0 }]);

  assert.equal(code, 1);
  assert.deepEqual(errors, ["Could not start Docker-based Go formatter: spawn docker ENOENT"]);
});

test("fails when the cleanup command exits with an error status", () => {
  const { code, errors } = run([{ status: 0 }, { status: 1 }]);

  assert.equal(code, 1);
  assert.deepEqual(errors, []);
});

test("reports a cleanup command that cannot be started", () => {
  const { code, errors } = run([{ status: 0 }, { error: new Error("boom") }]);

  assert.equal(code, 1);
  assert.deepEqual(errors, ["Could not clean up formatter project: boom"]);
});

test("the command line runs docker twice with a unique compose project name", (t) => {
  const sandbox = createToolSandbox();
  t.after(sandbox.cleanup);
  sandbox.install("docker");

  const result = spawnSync(process.execPath, [script], { encoding: "utf8", env: sandbox.env });

  assert.equal(result.status, 0);
  const [format, cleanup] = sandbox.calls("docker");
  const projectName = format[format.indexOf("--project-name") + 1];
  assert.match(projectName, /^war-room-format-\d+-[0-9a-f]{8}$/);
  assert.deepEqual(cleanup.slice(-3), [projectName, "down", "-v"]);
  assert.deepEqual(format.slice(-3), ["sh", "-c", formatScript]);
});

test("the command line exits with the status of the formatter", (t) => {
  const sandbox = createToolSandbox();
  t.after(sandbox.cleanup);
  sandbox.install("docker", { exitCodes: [4, 0] });

  const result = spawnSync(process.execPath, [script], { encoding: "utf8", env: sandbox.env });

  assert.equal(result.status, 4);
  assert.equal(sandbox.calls("docker").length, 2);
});
