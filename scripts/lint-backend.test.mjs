import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import test from "node:test";
import { lintBackend } from "./lint-backend.mjs";
import { createToolSandbox } from "./testing/fake-tools.mjs";

const script = join(import.meta.dirname, "lint-backend.mjs");

/** Lints with fake golangci-lint results, one per Go module. */
function run(results) {
  const calls = [];
  const output = { log: [], error: [] };
  const code = lintBackend({
    repoRoot: "/repo",
    spawn: (command, args, options) => {
      calls.push({ command, args, options });
      return results[calls.length - 1];
    },
    log: (message) => output.log.push(message),
    error: (message) => output.error.push(message),
  });
  return { calls, code, ...output };
}

test("lints the backend and e2e modules in their directories with the shared configuration", () => {
  const { calls, log } = run([{ status: 0 }, { status: 0 }]);

  assert.deepEqual(log, ["Linting Go module: backend", "Linting Go module: e2e"]);
  assert.deepEqual(
    calls.map((call) => call.command),
    ["golangci-lint", "golangci-lint"],
  );
  assert.deepEqual(
    calls.map((call) => call.args),
    Array(2).fill(["run", "--config", "/repo/backend/.golangci.yml", "./..."]),
  );
  assert.deepEqual(
    calls.map((call) => call.options.cwd),
    ["/repo/backend", "/repo/e2e"],
  );
});

test("succeeds when both modules are clean", () => {
  assert.equal(run([{ status: 0 }, { status: 0 }]).code, 0);
});

test("lints the e2e module even when the backend fails, and keeps the failure status", () => {
  const { calls, code } = run([{ status: 3 }, { status: 0 }]);

  assert.equal(calls.length, 2);
  assert.equal(code, 3);
});

test("fails with 1 when a linter run was stopped by a signal", () => {
  assert.equal(run([{ status: 0 }, { status: null }]).code, 1);
});

test("reports a golangci-lint that cannot be started and keeps linting", () => {
  const { calls, code, error } = run([{ error: new Error("spawn golangci-lint ENOENT") }, { status: 0 }]);

  assert.equal(calls.length, 2);
  assert.equal(code, 1);
  assert.deepEqual(error, ["Could not start golangci-lint for backend: spawn golangci-lint ENOENT"]);
});

test("the command line lints both modules and exits with the failing status", (t) => {
  const sandbox = createToolSandbox();
  t.after(sandbox.cleanup);
  sandbox.install("golangci-lint", { exitCodes: [0, 5] });

  const result = spawnSync(process.execPath, [script], { encoding: "utf8", env: sandbox.env });

  assert.equal(result.status, 5);
  assert.equal(result.stdout, "Linting Go module: backend\nLinting Go module: e2e\n");
  const [first] = sandbox.calls("golangci-lint");
  assert.deepEqual(first.slice(0, 2), ["run", "--config"]);
  assert.ok(first[2].endsWith("backend/.golangci.yml"));
});
