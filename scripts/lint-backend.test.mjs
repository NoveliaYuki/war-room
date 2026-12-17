/** @fileoverview Tests for the backend lint command, which runs against a fake golangci-lint. */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { lintBackend } from "./lint-backend.mjs";
import { createToolSandbox } from "./testing/fake-tools.mjs";

const script = join(import.meta.dirname, "lint-backend.mjs");

const withBaseline = [
  "linters:",
  "  exclusions:",
  "    # baseline-begin",
  "    rules:",
  "      - path: pkg/a\\.go",
  "        linters: [funlen]",
  "        text: TooLong",
  "        # baseline-end",
  "",
].join("\n");

/**
 * Lints with fake golangci-lint results, one per Go module, and the given configuration text.
 * @param {object[]} results - Fake process results, one per golangci-lint call.
 * @param {string} [config] - Text of the golangci-lint configuration.
 * @returns {{ calls: any[], code: number, written: string[], log: string[], error: string[] }} Calls, exit code and output.
 */
function run(results, config = "version: 2\n") {
  const calls = [];
  const written = [];
  const output = { log: [], error: [] };
  const code = lintBackend({
    repoRoot: "/repo",
    spawn: (command, args, options) => {
      calls.push({ command, args, options });
      return results[calls.length - 1];
    },
    log: (message) => output.log.push(message),
    error: (message) => output.error.push(message),
    readFile: () => config,
    writeConfig: (text) => {
      written.push(text);
      return { path: "/tmp/audit.yml", remove: () => written.push("removed") };
    },
  });
  return { calls, code, written, ...output };
}

/**
 * Builds a fake JSON report of golangci-lint.
 * @param {...object} issues - Findings in the report.
 * @returns {{ status: number, stdout: string }} A fake process result.
 */
function report(...issues) {
  return { status: issues.length ? 1 : 0, stdout: JSON.stringify({ Issues: issues.length ? issues : null }) };
}

const tooLong = {
  FromLinter: "funlen",
  Text: "Function 'TooLong' is too long",
  Pos: { Filename: "/repo/backend/pkg/a.go" },
};

test("lints the backend and e2e modules in their directories with the shared configuration", () => {
  const { calls, log } = run([{ status: 0 }, { status: 0 }]);

  assert.deepEqual(log.slice(0, 2), ["Linting Go module: backend", "Linting Go module: e2e"]);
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

test("checks the baseline without its exceptions and accepts entries that still match a finding", () => {
  const { calls, code, written, error, log } = run(
    [{ status: 0 }, { status: 0 }, report(tooLong), report()],
    withBaseline,
  );

  assert.equal(code, 0);
  assert.equal(calls.length, 4);
  assert.deepEqual(calls[2].args, [
    "run",
    "--config",
    "/tmp/audit.yml",
    "--output.json.path",
    "stdout",
    "--output.text.path",
    "/dev/null",
    "--show-stats=false",
    "./...",
  ]);
  assert.deepEqual(
    calls.slice(2).map((call) => call.options.cwd),
    ["/repo/backend", "/repo/e2e"],
  );
  assert.equal(written[0], "linters:\n  exclusions:\n");
  assert.equal(written[1], "removed");
  assert.deepEqual(error, []);
  assert.equal(log.at(-1), "Checking the baseline exceptions of backend/.golangci.yml");
});

test("fails when a baseline exception matches no finding", () => {
  const { code, error } = run([{ status: 0 }, { status: 0 }, report(), report()], withBaseline);

  assert.equal(code, 1);
  assert.deepEqual(error, ["stale baseline exception in backend/.golangci.yml: funlen pkg/a\\.go TooLong"]);
});

test("fails when the audit run prints no report", () => {
  const { code, error, written } = run([{ status: 0 }, { status: 0 }, { status: 3, stderr: "bad flag" }], withBaseline);

  assert.equal(code, 1);
  assert.deepEqual(error, ["golangci-lint printed no report for backend (bad flag)"]);
  assert.equal(written.at(-1), "removed");
});

test("fails when a baseline entry is written in an unknown form", () => {
  const broken = withBaseline.replace("        linters: [funlen]\n", "");

  const { code, error } = run([{ status: 0 }, { status: 0 }], broken);

  assert.equal(code, 1);
  assert.match(error[0], /not written as path, linters, text/);
});

test("skips the baseline check when a module failed", () => {
  assert.equal(run([{ status: 3 }, { status: 0 }], withBaseline).calls.length, 2);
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

test("writes the configuration without the baseline to a temporary file that is deleted afterwards", () => {
  const seen = [];
  const code = lintBackend({
    repoRoot: "/repo",
    spawn: (_command, args) => {
      const config = args[args.indexOf("--config") + 1];
      if (config.endsWith("golangci.yml") && !config.startsWith("/repo")) {
        seen.push({ config, text: readFileSync(config, "utf8") });
        return { status: 0, stdout: JSON.stringify({ Issues: [tooLong] }) };
      }
      return { status: 0 };
    },
    log: () => {},
    error: () => {},
    readFile: () => withBaseline,
  });

  assert.equal(code, 0);
  assert.equal(seen[0].text, "linters:\n  exclusions:\n");
  assert.equal(existsSync(seen[0].config), false);
});
