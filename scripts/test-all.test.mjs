/** @fileoverview Tests for the full test command and its list of quality gates. */

import assert from "node:assert/strict";
import { join } from "node:path";
import test from "node:test";
import { createSuites, runSuites } from "./test-all.mjs";

/**
 * Runs suites with a fake spawn that returns one result per invocation.
 * @param {import('./test-all.mjs').Suite[] | undefined} suites - The suites to run, or undefined for the default list.
 * @param {object[]} results - The fake process results in call order.
 * @returns {{ calls: any[], log: string[], code: number }} The calls, the printed headings, and the exit code.
 */
function run(suites, results) {
  const calls = [];
  const log = [];
  const code = runSuites(suites, {
    spawn: (command, args, options) => {
      calls.push({ command, args, options });
      return results[calls.length - 1];
    },
    log: (message) => log.push(message),
  });
  return { calls, log, code };
}

test("runs the root script tests as a single suite through npm", () => {
  const suites = createSuites("/repo", "linux");
  const scriptSuite = suites.find((suite) => suite.args.includes("test:scripts"));

  assert.deepEqual(scriptSuite, {
    name: "Root tooling script tests (90% coverage)",
    command: "npm",
    args: ["run", "test:scripts"],
    cwd: "/repo",
  });
  assert.equal(suites.filter((suite) => suite.args.includes("--test")).length, 0);
});

test("orders the quality gates from the version check to the browser tests", () => {
  const suites = createSuites("/repo", "linux");

  assert.equal(suites[0].args[0], "scripts/check-version.mjs");
  assert.equal(suites.at(-1).name, "Playwright browser tests");
  assert.equal(suites.length, 10);
});

test("runs each suite in the directory of the module it belongs to", () => {
  const byName = Object.fromEntries(createSuites("/repo", "linux").map((suite) => [suite.name, suite]));

  assert.equal(byName["Static demo package build"].cwd, join("/repo", "frontend"));
  assert.equal(byName["Backend integration tests"].cwd, join("/repo", "backend"));
  assert.equal(byName["Playwright browser tests"].cwd, join("/repo", "e2e"));
  assert.equal(byName["Backend and frontend quality gates"].cwd, "/repo");
});

test("uses the npm.cmd executable on Windows only", () => {
  const commands = (platform) => new Set(createSuites("/repo", platform).map((suite) => suite.command));

  assert.ok(commands("win32").has("npm.cmd"));
  assert.ok(!commands("win32").has("npm"));
  assert.ok(commands("darwin").has("npm"));
  assert.ok(!commands("darwin").has("npm.cmd"));
});

test("prints a heading for each suite and succeeds when every suite passes", () => {
  const suites = [
    { name: "first", command: "a", args: ["1"], cwd: "/one" },
    { name: "second", command: "b", args: ["2", "3"], cwd: "/two" },
  ];

  const { calls, log, code } = run(suites, [{ status: 0 }, { status: 0 }]);

  assert.equal(code, 0);
  assert.deepEqual(log, ["\n=== first ===", "\n=== second ==="]);
  assert.deepEqual(calls, [
    { command: "a", args: ["1"], options: { cwd: "/one", stdio: "inherit" } },
    { command: "b", args: ["2", "3"], options: { cwd: "/two", stdio: "inherit" } },
  ]);
});

test("keeps running after a failure and reports overall failure", () => {
  const suites = [
    { name: "broken", command: "a", args: [], cwd: "/" },
    { name: "fine", command: "b", args: [], cwd: "/" },
  ];

  const { calls, code } = run(suites, [{ status: 1 }, { status: 0 }]);

  assert.equal(calls.length, 2);
  assert.equal(code, 1);
});

test("counts a suite that cannot be started as a failure", () => {
  const { code } = run(
    [{ name: "missing", command: "a", args: [], cwd: "/" }],
    [{ status: null, error: new Error("ENOENT") }],
  );

  assert.equal(code, 1);
});

test("runs the full default suite list when none is given", () => {
  const { calls, log, code } = run(undefined, Array(10).fill({ status: 0 }));

  assert.equal(code, 0);
  assert.equal(calls.length, 10);
  assert.equal(log.length, 10);
  assert.equal(calls[0].command, process.execPath);
});
