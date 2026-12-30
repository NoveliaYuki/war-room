/** @fileoverview Tests for running the lint tools. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { TOOLS, isCi, lintExtra } from "./lint-extra.mjs";

const script = join(import.meta.dirname, "lint-extra.mjs");
const EXCEPTIONS = "frontend/lint-exceptions.json";
const notGit = { status: 128, stdout: "" };

/**
 * Creates a repository tree in a temporary directory.
 * @param {import("node:test").TestContext} t - Test context that removes the tree afterwards.
 * @param {Record<string, string>} files - File contents keyed by relative path.
 * @returns {string} The repository root.
 */
function createRepo(t, files) {
  const root = mkdtempSync(join(tmpdir(), "war-room-lint-extra-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), content);
  }
  return root;
}

/**
 * Runs the lint tools with a fake process starter.
 * @param {string} root - Repository root.
 * @param {string[]} argv - Command line arguments.
 * @param {(command: string, args: string[], options: any) => any} [answer] - Result for each command that is not Git.
 * @param {Record<string, string>} [env] - Environment variables.
 * @returns {{ code: number, calls: { command: string, args: string[], options: any }[], log: string[], error: string[] }} Outcome.
 */
function run(root, argv, answer = () => ({ status: 0 }), env = {}) {
  const calls = [];
  const output = { log: [], error: [] };
  const code = lintExtra({
    argv,
    repoRoot: root,
    env,
    spawn: (command, args, options) => {
      if (command === "git") return notGit;
      calls.push({ command, args, options });
      return answer(command, args, options);
    },
    log: (message) => output.log.push(message),
    error: (message) => output.error.push(message),
  });
  return { code, calls, ...output };
}

/**
 * Fakes a process start that fails because the tool is not installed.
 * @returns {{ error: Error }} The failed result.
 */
const missing = () => ({ error: Object.assign(new Error("spawn shellcheck ENOENT"), { code: "ENOENT" }) });

test("rejects an unknown tool name", (t) => {
  const { code, error, calls } = run(createRepo(t, {}), ["nope"]);

  assert.equal(code, 1);
  assert.match(error[0], /Unknown lint tool: nope\. Choose from js, css, html, json, shell/);
  assert.deepEqual(calls, []);
});

test("passes files of the right kind to each external tool", (t) => {
  const root = createRepo(t, {
    "scripts/a.sh": "",
    "scripts/githooks/pre-commit": "",
    "b.txt": "",
    "docker-compose.yml": "",
    ".github/workflows/ci.yml": "",
    "backend/Dockerfile": "",
    "e2e/Dockerfile.test": "",
    "tools.Dockerfile": "",
  });

  const { code, calls } = run(root, ["shell", "yaml", "workflows", "docker"]);

  assert.equal(code, 0);
  assert.deepEqual(
    calls.map(({ command, args }) => [command, ...args]),
    [
      ["shellcheck", "scripts/a.sh", "scripts/githooks/pre-commit"],
      [
        "yamllint",
        "--strict",
        "--config-file",
        "config/yamllint.yml",
        ".github/workflows/ci.yml",
        "docker-compose.yml",
      ],
      ["actionlint", ".github/workflows/ci.yml"],
      ["hadolint", "--no-color", "backend/Dockerfile", "e2e/Dockerfile.test", "tools.Dockerfile"],
    ],
  );
  assert.equal(calls[0].options.cwd, root);
});

test("does not start a tool when the repository has no file for it", (t) => {
  const { code, calls } = run(createRepo(t, { "a.txt": "" }), ["shell", "docker"]);

  assert.equal(code, 0);
  assert.deepEqual(calls, []);
});

test("prints the output of a tool that finds problems and fails", (t) => {
  const root = createRepo(t, { "a.sh": "" });

  const failing = run(root, ["shell"], () => ({ status: 1, stdout: "a.sh:1:1: note\n", stderr: "more\n" }));
  const silent = run(root, ["shell"], () => ({ status: 2 }));

  assert.equal(failing.code, 1);
  assert.deepEqual(failing.error, ["a.sh:1:1: note\nmore"]);
  assert.deepEqual(silent.error, ["shellcheck exited with status 2"]);
});

test("fails with install advice when a tool is not installed", (t) => {
  const { code, error } = run(createRepo(t, { "a.sh": "" }), ["shell"], missing);

  assert.equal(code, 1);
  assert.match(error[0], /shellcheck is not installed \(0\.11\.0\)/);
  assert.match(error[0], /LINT_SKIP_HOST_TOOLS=1/);
});

test("skips a missing tool on a host when asked to, but never in CI", (t) => {
  const root = createRepo(t, { "a.sh": "" });

  const host = run(root, ["shell"], missing, { LINT_SKIP_HOST_TOOLS: "1" });
  const ci = run(root, ["shell"], missing, { LINT_SKIP_HOST_TOOLS: "1", CI: "true" });

  assert.equal(host.code, 0);
  assert.deepEqual(host.log, [
    "Linting shellcheck (shell scripts)",
    "Skipped shellcheck: not installed and LINT_SKIP_HOST_TOOLS=1 is set.",
  ]);
  assert.equal(ci.code, 1);
});

test("treats a tool that fails to run for another reason as a failure", (t) => {
  const root = createRepo(t, { "a.sh": "" });

  const { code, error } = run(root, ["shell"], () => ({ error: new Error("spawn shellcheck E2BIG") }), {
    LINT_SKIP_HOST_TOOLS: "1",
  });

  assert.equal(code, 1);
  assert.deepEqual(error, ["spawn shellcheck E2BIG"]);
});

test("detects CI from the CI variable", () => {
  assert.deepEqual([{}, { CI: "" }, { CI: "0" }, { CI: "false" }, { CI: "true" }, { CI: "1" }].map(isCi), [
    false,
    false,
    false,
    false,
    true,
    true,
  ]);
});

test("checks that every JSON file parses and names the broken ones", (t) => {
  const root = createRepo(t, { "a.json": '{ "a": 1 }', "b.json": '{ "a": }', "c.json": "", "d.txt": "{" });

  const { code, error } = run(root, ["json"]);

  assert.equal(code, 1);
  assert.equal(error.length, 2);
  assert.match(error[0], /^b\.json: invalid JSON/);
  assert.match(error[1], /^c\.json: invalid JSON/);
  assert.equal(run(createRepo(t, { "ok.json": "[]" }), ["json"]).code, 0);
});

/**
 * Creates a repository with the node tools installed and the given recorded exceptions.
 * @param {import("node:test").TestContext} t - Test context that removes the tree afterwards.
 * @param {object} exceptions - Contents of the exceptions file.
 * @param {Record<string, string>} [extra] - More files.
 * @returns {string} The repository root.
 */
function nodeToolRepo(t, exceptions, extra = {}) {
  return createRepo(t, {
    "frontend/node_modules/eslint/bin/eslint.js": "",
    "frontend/node_modules/stylelint/bin/stylelint.mjs": "",
    "frontend/node_modules/html-validate/bin/html-validate.mjs": "",
    [EXCEPTIONS]: JSON.stringify(exceptions),
    "src/a.js": "",
    "src/b.mjs": "",
    "src/a.css": "",
    "src/index.html": "",
    ...extra,
  });
}

/**
 * Builds an ESLint report with one finding and one syntax error.
 * @param {string} root - Repository root.
 * @returns {string} The JSON report.
 */
const eslintReport = (root) =>
  JSON.stringify([
    { filePath: `${root}/src/a.js`, messages: [{ ruleId: "no-var", line: 3, message: "Unexpected var." }] },
    { filePath: `${root}/src/b.mjs`, messages: [{ ruleId: null, message: "Parsing error", fatal: true }] },
  ]);

test("starts ESLint with the shared configuration on every JavaScript file", (t) => {
  const root = nodeToolRepo(t, { eslint: { "no-var": { "src/a.js": 1 } } });

  const { code, calls, error } = run(root, ["js"], () => ({ status: 1, stdout: eslintReport(root) }));

  assert.equal(code, 1);
  assert.equal(calls[0].command, process.execPath);
  assert.deepEqual(calls[0].args, [
    join(root, "frontend/node_modules/eslint/bin/eslint.js"),
    "--config",
    "frontend/eslint.config.mjs",
    "--format",
    "json",
    "src/a.js",
    "src/b.mjs",
  ]);
  assert.deepEqual(error, ["src/b.mjs:1: parse-error Parsing error"]);
});

test("passes when ESLint findings match the recorded exceptions", (t) => {
  const root = nodeToolRepo(t, { eslint: { "no-var": { "src/a.js": 1 }, "parse-error": { "src/b.mjs": 1 } } });

  assert.equal(run(root, ["js"], () => ({ status: 1, stdout: eslintReport(root) })).code, 0);
});

test("reads stylelint and html-validate reports, including the JSON that stylelint prints to stderr", (t) => {
  const root = nodeToolRepo(t, { stylelint: {}, "html-validate": {} });
  const stylelint = JSON.stringify([
    {
      source: `${root}/src/a.css`,
      warnings: [{ rule: "no-duplicate-selectors", line: 4, text: "Unexpected duplicate" }],
    },
    { source: "elsewhere.css", warnings: [{ text: "Unknown word", line: 0 }] },
  ]);
  const htmlValidate = JSON.stringify([
    {
      filePath: `${root}/src/index.html`,
      messages: [{ ruleId: "dialog-name", line: 9, message: "Dialog needs a name" }],
    },
  ]);

  const css = run(root, ["css"], () => ({ status: 2, stderr: stylelint }));
  const html = run(root, ["html"], () => ({ status: 1, stdout: htmlValidate }));

  assert.deepEqual(css.error, [
    "src/a.css:4: no-duplicate-selectors Unexpected duplicate",
    "elsewhere.css:1: parse-error Unknown word",
  ]);
  assert.deepEqual(html.error, ["src/index.html:9: dialog-name Dialog needs a name"]);
  assert.deepEqual(css.calls[0].args.slice(1, 5), ["--config", "frontend/.stylelintrc.json", "--formatter", "json"]);
  assert.deepEqual(html.calls[0].args.slice(-1), ["src/index.html"]);
});

test("passes when a node tool prints nothing", (t) => {
  assert.equal(run(nodeToolRepo(t, {}), ["css"]).code, 0);
});

test("fails with install advice when the frontend dependencies are missing", (t) => {
  const { code, error } = run(createRepo(t, { [EXCEPTIONS]: "{}" }), ["js"]);

  assert.equal(code, 1);
  assert.deepEqual(error, ["frontend/node_modules/eslint/bin/eslint.js not found; run npm ci --prefix frontend"]);
});

test("fails when a node tool cannot start or prints no JSON report", (t) => {
  const root = nodeToolRepo(t, {});

  const crashed = run(root, ["js"], () => ({ error: new Error("spawn failed") }));
  const garbled = run(root, ["js"], () => ({ status: 2, stderr: "Oops, configuration is broken" }));

  assert.deepEqual(crashed.error, ["spawn failed"]);
  assert.deepEqual(garbled.error, [
    "frontend/node_modules/eslint/bin/eslint.js did not print a JSON report:",
    "Oops, configuration is broken",
  ]);
});

test("--tighten lowers recorded counts and refuses to record new findings", (t) => {
  const exceptions = { eslint: { "no-var": { "src/a.js": 5 } }, quality: { complexity: { "x.js:f": 11 } } };
  const root = nodeToolRepo(t, exceptions, { "src/x.js": "" });
  const answer = () => ({ status: 1, stdout: eslintReport(root) });

  const refused = run(root, ["--tighten", "js"], answer);
  assert.equal(refused.code, 1);
  assert.deepEqual(refused.error, ["src/b.mjs:1: parse-error Parsing error"]);

  const onlyVar = () => ({
    status: 1,
    stdout: JSON.stringify([
      { filePath: `${root}/src/a.js`, messages: [{ ruleId: "no-var", line: 3, message: "Unexpected var." }] },
    ]),
  });
  const tightened = run(root, ["--tighten", "js"], onlyVar);
  assert.equal(tightened.code, 0);
  assert.deepEqual(JSON.parse(readFileSync(join(root, EXCEPTIONS), "utf8")), {
    eslint: { "no-var": { "src/a.js": 1 } },
    quality: { complexity: { "x.js:f": 11 } },
  });
  assert.equal(run(root, ["js"], onlyVar).code, 0);
});

test("checks the nginx configuration in a temporary directory with the container paths replaced", (t) => {
  const root = createRepo(t, {
    "frontend/nginx.conf":
      "server {\n  include /etc/nginx/war-room-security-headers.conf;\n  location /api/ { proxy_pass http://backend:4040/api/; }\n}\n",
    "frontend/security-headers.conf": "add_header X-Test 1;\n",
  });
  const seen = {};

  const { code, calls } = run(root, ["nginx"], (command, args) => {
    const main = readFileSync(args[args.indexOf("-c") + 1], "utf8");
    const site = readFileSync(/include (.+);/.exec(main)[1], "utf8");
    seen.site = site;
    seen.headers = readFileSync(
      /include (.+war-room-security-headers|.+security-headers\.conf);/.exec(site)[1],
      "utf8",
    );
    seen.directory = args[args.indexOf("-p") + 1];
    return { status: 0 };
  });

  assert.equal(code, 0);
  assert.equal(calls[0].command, "nginx");
  assert.deepEqual(calls[0].args.slice(0, 2), ["-t", "-p"]);
  assert.match(seen.site, /proxy_pass http:\/\/127\.0\.0\.1:4040\/api\/;/);
  assert.equal(seen.headers, "add_header X-Test 1;\n");
  assert.throws(() => readFileSync(join(seen.directory, "nginx.conf")), { code: "ENOENT" });
});

test("reports a failing nginx check", (t) => {
  const root = createRepo(t, { "frontend/nginx.conf": "server {}\n", "frontend/security-headers.conf": "" });

  const { code, error } = run(root, ["nginx"], () => ({ status: 1, stderr: "nginx: [emerg] unknown directive" }));

  assert.equal(code, 1);
  assert.deepEqual(error, ["nginx: [emerg] unknown directive"]);
});

test("describes every tool", () => {
  for (const [name, tool] of Object.entries(TOOLS)) {
    assert.ok(tool.title, name);
    if (tool.binary) assert.ok(tool.version, name);
  }
});

test("the command line prints the tools it ran and the exit status", () => {
  const result = spawnSync(process.execPath, [script, "nope"], { encoding: "utf8" });

  assert.equal(result.status, 1);
  assert.match(result.stderr, /Unknown lint tool: nope/);
});
