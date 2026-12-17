/** @fileoverview Tests for the Docker test stack runner, which runs against a fake docker. */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import test from "node:test";
import { runDockerTest } from "./docker-test.mjs";
import { createToolSandbox } from "./testing/fake-tools.mjs";

const script = join(import.meta.dirname, "docker-test.mjs");

/**
 * Runs the Docker test stack with fake docker results, one per invocation.
 * @param {object[]} results - The fake process results in call order.
 * @returns {{ calls: any[], errors: string[], code: number }} The calls, the errors, and the exit code.
 */
function run(results) {
  const calls = [];
  const errors = [];
  const code = runDockerTest({
    spawn: (command, args, options) => {
      calls.push({ command, args, options });
      return results[calls.length - 1];
    },
    error: (message) => errors.push(message),
  });
  return { calls, errors, code };
}

test("starts the test service, aborts on exit, and takes the exit code from it", () => {
  const { calls } = run([{ status: 0 }, { status: 0 }]);

  assert.equal(calls[0].command, "docker");
  assert.deepEqual(calls[0].args, [
    "compose",
    "--project-name",
    "war-room-precommit",
    "up",
    "--build",
    "--abort-on-container-exit",
    "--exit-code-from",
    "test",
    "test",
  ]);
  assert.equal(calls[0].options.stdio, "inherit");
});

test("stops the compose project after the run", () => {
  const { calls, code } = run([{ status: 0 }, { status: 0 }]);

  assert.equal(code, 0);
  assert.deepEqual(calls[1].args, ["compose", "--project-name", "war-room-precommit", "down"]);
});

test("forwards the test stack exit code and still cleans up", () => {
  const { calls, code } = run([{ status: 17 }, { status: 0 }]);

  assert.equal(code, 17);
  assert.equal(calls.length, 2);
});

test("keeps the test failure code when the cleanup also fails", () => {
  assert.equal(run([{ status: 17 }, { status: 1 }]).code, 17);
});

test("fails with 1 when the test stack was stopped by a signal", () => {
  assert.equal(run([{ status: null }, { status: 0 }]).code, 1);
});

test("reports a Docker that cannot be started", () => {
  const { code, errors } = run([{ error: new Error("spawn docker ENOENT") }, { status: 0 }]);

  assert.equal(code, 1);
  assert.deepEqual(errors, ["Could not start Docker test stack: spawn docker ENOENT"]);
});

test("turns a successful run into a failure when the cleanup exits with an error status", () => {
  const { code, errors } = run([{ status: 0 }, { status: 1 }]);

  assert.equal(code, 1);
  assert.deepEqual(errors, []);
});

test("reports a cleanup that cannot be started", () => {
  const { code, errors } = run([{ status: 0 }, { error: new Error("boom") }]);

  assert.equal(code, 1);
  assert.deepEqual(errors, ["Could not clean up Docker test stack: boom"]);
});

test("the command line runs the stack and then the cleanup through docker", (t) => {
  const sandbox = createToolSandbox();
  t.after(sandbox.cleanup);
  sandbox.install("docker");

  const result = spawnSync(process.execPath, [script], { encoding: "utf8", env: sandbox.env });

  assert.equal(result.status, 0);
  assert.deepEqual(
    sandbox.calls("docker").map((call) => call.at(-1)),
    ["test", "down"],
  );
});

test("the command line exits with the exit code of the test stack", (t) => {
  const sandbox = createToolSandbox();
  t.after(sandbox.cleanup);
  sandbox.install("docker", { exitCodes: [9, 0] });

  const result = spawnSync(process.execPath, [script], { encoding: "utf8", env: sandbox.env });

  assert.equal(result.status, 9);
});
