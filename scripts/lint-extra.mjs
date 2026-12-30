/**
 * @fileoverview Runs the lint tools for JavaScript, CSS, HTML, JSON, shell scripts, YAML, workflows, Dockerfiles and
 * the nginx configuration. Usage: `node scripts/lint-extra.mjs [--tighten] [tool...]`, where a tool is one of
 * `js`, `css`, `html`, `json`, `shell`, `yaml`, `workflows`, `docker` and `nginx` (all of them by default).
 */
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { listFiles } from "./lint-files.mjs";
import { checkExceptions, tightenExceptions } from "./lint-ratchet.mjs";
import { runIfEntryPoint, spawnProcess } from "./main-module.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const EXCEPTIONS_FILE = "frontend/lint-exceptions.json";
const MAX_OUTPUT = 512 * 1024 * 1024;
const NGINX_INCLUDES = { "/etc/nginx/war-room-security-headers.conf": "frontend/security-headers.conf" };

/**
 * @typedef {object} Context What a tool needs to run.
 * @property {string} root - Repository root.
 * @property {import('./main-module.mjs').SpawnFunction} spawn - Process starter.
 * @property {() => string[]} files - Lists the checked repository files.
 * @property {(file: string) => boolean} exists - Whether a repository file exists.
 * @property {(file: string) => string} read - Reads a repository file as text.
 */

/**
 * @typedef {object} Outcome The result of one tool.
 * @property {"pass" | "fail" | "missing"} status - Whether the tool passed, found problems, or could not start.
 * @property {string[]} [messages] - Lines to print after a failure.
 */

/**
 * @typedef {object} Tool One lint tool.
 * @property {string} title - Name printed before the tool runs.
 * @property {string} [binary] - Executable that must be installed on the host, with `version` pinned by the test image.
 * @property {string} [version] - Version installed in the test image.
 * @property {(context: Context, options: { tighten: boolean }) => Outcome} run - Runs the tool.
 */

/**
 * Selects the files that end with one of the extensions.
 * @param {string[]} files - Repository files.
 * @param {...string} extensions - Extensions with their dot.
 * @returns {string[]} The matching files.
 */
function withExtension(files, ...extensions) {
  return files.filter((file) => extensions.some((extension) => file.endsWith(extension)));
}

/**
 * Starts an installed tool and reports its output as a failure when it exits with an error.
 * @param {Context} context - Run context.
 * @param {string} command - Executable name or path.
 * @param {string[]} args - Arguments.
 * @returns {Outcome} Pass when the exit code is zero.
 */
function runCommand(context, command, args) {
  const result = context.spawn(command, args, { cwd: context.root, encoding: "utf8", maxBuffer: MAX_OUTPUT });
  if (result.error)
    return {
      status: /** @type {NodeJS.ErrnoException} */ (result.error).code === "ENOENT" ? "missing" : "fail",
      messages: [result.error.message],
    };
  if (result.status === 0) return { status: "pass" };
  const output = `${result.stdout || ""}${result.stderr || ""}`.trimEnd();
  return { status: "fail", messages: [output || `${command} exited with status ${result.status}`] };
}

/**
 * Runs a command that checks a list of files.
 * @param {string} command - Executable name.
 * @param {(files: string[]) => string[]} args - Builds the arguments from the matching files.
 * @param {(files: string[]) => string[]} select - Chooses the files to check.
 * @returns {Tool["run"]} A tool runner.
 */
function checkFiles(command, args, select) {
  return (context) => {
    const files = select(context.files());
    return files.length ? runCommand(context, command, args(files)) : { status: "pass" };
  };
}

/**
 * Starts a tool installed in `frontend/node_modules` and returns its output.
 * @param {Context} context - Run context.
 * @param {string} script - Script path relative to the repository root.
 * @param {string[]} args - Arguments.
 * @returns {{ result?: ReturnType<import('./main-module.mjs').SpawnFunction>, missing?: Outcome }} The process result, or a
 *   missing outcome when the dependencies are not installed.
 */
function runNodeTool(context, script, args) {
  if (!context.exists(script)) {
    return { missing: { status: "missing", messages: [`${script} not found; run npm ci --prefix frontend`] } };
  }
  const options = { cwd: context.root, encoding: "utf8", maxBuffer: MAX_OUTPUT };
  return { result: context.spawn(process.execPath, [join(context.root, script), ...args], options) };
}

/**
 * Compares the findings of a node tool with the recorded exceptions, or tightens them.
 * @param {Context} context - Run context.
 * @param {string} section - Section of the exceptions file that belongs to the tool.
 * @param {import('./lint-ratchet.mjs').Finding[]} findings - Findings of the run.
 * @param {boolean} tighten - Whether to rewrite the section instead of failing on stale exceptions.
 * @returns {Outcome} Pass when findings and exceptions agree.
 */
function applyExceptions(context, section, findings, tighten) {
  const data = JSON.parse(context.read(EXCEPTIONS_FILE));
  const recorded = data[section] || {};
  if (tighten) {
    const { exceptions, refused } = tightenExceptions(findings, recorded);
    if (refused.length) return { status: "fail", messages: refused };
    writeFileSync(
      join(context.root, EXCEPTIONS_FILE),
      `${JSON.stringify({ ...data, [section]: exceptions }, null, 2)}\n`,
    );
    return { status: "pass" };
  }
  const failures = checkExceptions(findings, recorded, context.exists);
  return failures.length ? { status: "fail", messages: failures } : { status: "pass" };
}

/**
 * Builds a runner for a node tool whose JSON report lists findings.
 * @param {object} definition - How to start the tool and read its report.
 * @param {string} definition.script - Script path relative to the repository root.
 * @param {string} definition.section - Section of the exceptions file.
 * @param {string[]} definition.args - Arguments before the file list.
 * @param {string[]} definition.extensions - Extensions of the files to check.
 * @param {(report: any, root: string) => import('./lint-ratchet.mjs').Finding[]} definition.parse - Reads the report.
 * @returns {Tool["run"]} A tool runner.
 */
function ratchetTool({ script, section, args, extensions, parse }) {
  return (context, { tighten }) => {
    const { result, missing } = runNodeTool(context, script, [
      ...args,
      ...withExtension(context.files(), ...extensions),
    ]);
    if (missing) return missing;
    if (result.error) return { status: "fail", messages: [result.error.message] };
    let report;
    try {
      report = JSON.parse(result.stdout || result.stderr || "[]");
    } catch {
      return {
        status: "fail",
        messages: [`${script} did not print a JSON report:`, `${result.stderr || result.stdout}`],
      };
    }
    return applyExceptions(context, section, parse(report, context.root), tighten);
  };
}

/**
 * Makes an absolute path relative to the repository root.
 * @param {string} file - Absolute or relative path.
 * @param {string} base - Repository root.
 * @returns {string} The path relative to the root, with forward slashes.
 */
function relativePath(file, base) {
  return file.startsWith(base)
    ? file
        .slice(base.length + 1)
        .split("\\")
        .join("/")
    : file;
}

/**
 * Reads an ESLint JSON report.
 * @param {any[]} report - ESLint results.
 * @param {string} base - Repository root.
 * @returns {import('./lint-ratchet.mjs').Finding[]} Findings; syntax errors have the rule `parse-error`.
 */
function parseEslint(report, base) {
  return report.flatMap((entry) =>
    entry.messages.map((message) => ({
      rule: message.ruleId || "parse-error",
      file: relativePath(entry.filePath, base),
      line: message.line || 1,
      message: message.message,
    })),
  );
}

/**
 * Reads a stylelint JSON report.
 * @param {any[]} report - Stylelint results.
 * @param {string} base - Repository root.
 * @returns {import('./lint-ratchet.mjs').Finding[]} Findings.
 */
function parseStylelint(report, base) {
  return report.flatMap((entry) =>
    entry.warnings.map((warning) => ({
      rule: warning.rule || "parse-error",
      file: relativePath(entry.source, base),
      line: warning.line || 1,
      message: warning.text,
    })),
  );
}

/**
 * Reads an html-validate JSON report.
 * @param {any[]} report - html-validate results.
 * @param {string} base - Repository root.
 * @returns {import('./lint-ratchet.mjs').Finding[]} Findings.
 */
function parseHtmlValidate(report, base) {
  return report.flatMap((entry) =>
    entry.messages.map((message) => ({
      rule: message.ruleId || "parse-error",
      file: relativePath(entry.filePath, base),
      line: message.line || 1,
      message: message.message,
    })),
  );
}

/**
 * Checks that every JSON file parses.
 * @param {Context} context - Run context.
 * @returns {Outcome} Pass when every file is valid JSON.
 */
function runJson(context) {
  const messages = [];
  for (const file of withExtension(context.files(), ".json")) {
    try {
      JSON.parse(context.read(file));
    } catch (error) {
      const position = /position (\d+)/.exec(error.message);
      messages.push(`${file}: invalid JSON${position ? ` near character ${position[1]}` : ""}`);
    }
  }
  return messages.length ? { status: "fail", messages } : { status: "pass" };
}

/**
 * Checks the nginx configuration with `nginx -t`, using a temporary main file.
 * The configuration's included header file is copied to a temporary path and upstream host names, which nginx resolves
 * at start, are replaced by a loopback address, because neither exists outside the container.
 * @param {Context} context - Run context.
 * @returns {Outcome} Pass when nginx accepts the configuration.
 */
function runNginx(context) {
  const directory = mkdtempSync(join(tmpdir(), "war-room-nginx-"));
  try {
    let site = context.read("frontend/nginx.conf").replace(/(proxy_pass\s+https?:\/\/)[A-Za-z][\w.-]*/g, "$1127.0.0.1");
    for (const [target, source] of Object.entries(NGINX_INCLUDES)) {
      const copy = join(directory, source.split("/").pop());
      writeFileSync(copy, context.read(source));
      site = site.split(target).join(copy);
    }
    writeFileSync(join(directory, "site.conf"), site);
    const main = `pid ${directory}/nginx.pid;\nerror_log stderr;\nevents {}\nhttp {\n  include ${directory}/site.conf;\n}\n`;
    writeFileSync(join(directory, "nginx.conf"), main);
    return runCommand(context, "nginx", ["-t", "-p", directory, "-c", join(directory, "nginx.conf")]);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

/** @type {Record<string, Tool>} */
export const TOOLS = {
  js: {
    title: "ESLint (JavaScript syntax, unused code, JSDoc)",
    run: ratchetTool({
      script: "frontend/node_modules/eslint/bin/eslint.js",
      section: "eslint",
      args: ["--config", "frontend/eslint.config.mjs", "--format", "json"],
      extensions: [".js", ".mjs"],
      parse: parseEslint,
    }),
  },
  css: {
    title: "stylelint (CSS)",
    run: ratchetTool({
      script: "frontend/node_modules/stylelint/bin/stylelint.mjs",
      section: "stylelint",
      args: ["--config", "frontend/.stylelintrc.json", "--formatter", "json"],
      extensions: [".css"],
      parse: parseStylelint,
    }),
  },
  html: {
    title: "html-validate (HTML)",
    run: ratchetTool({
      script: "frontend/node_modules/html-validate/bin/html-validate.mjs",
      section: "html-validate",
      args: ["--config", "frontend/.htmlvalidate.json", "--formatter", "json"],
      extensions: [".html"],
      parse: parseHtmlValidate,
    }),
  },
  json: { title: "JSON syntax", run: runJson },
  shell: {
    title: "shellcheck (shell scripts)",
    binary: "shellcheck",
    version: "0.11.0",
    run: checkFiles(
      "shellcheck",
      (files) => files,
      (files) => files.filter((file) => file.endsWith(".sh") || file.startsWith("scripts/githooks/")),
    ),
  },
  yaml: {
    title: "yamllint (YAML)",
    binary: "yamllint",
    version: "1.38.0",
    run: checkFiles(
      "yamllint",
      (files) => ["--strict", "--config-file", "config/yamllint.yml", ...files],
      (files) => withExtension(files, ".yml", ".yaml"),
    ),
  },
  workflows: {
    title: "actionlint (GitHub Actions workflows)",
    binary: "actionlint",
    version: "1.7.12",
    run: checkFiles(
      "actionlint",
      (files) => files,
      (files) => withExtension(files, ".yml", ".yaml").filter((file) => file.startsWith(".github/workflows/")),
    ),
  },
  docker: {
    title: "hadolint (Dockerfiles)",
    binary: "hadolint",
    version: "2.12.0",
    run: checkFiles(
      "hadolint",
      (files) => ["--no-color", ...files],
      (files) => files.filter((file) => /(^|\/)Dockerfile(\.[^/]*)?$|\.Dockerfile$/.test(file)),
    ),
  },
  nginx: { title: "nginx -t (nginx configuration)", binary: "nginx", version: "any", run: runNginx },
};

/**
 * Returns whether the run happens in CI or in the test image, where no tool may be skipped.
 * @param {Record<string, string | undefined>} env - Process environment.
 * @returns {boolean} True when `CI` is set to a value other than empty, `0` or `false`.
 */
export function isCi(env) {
  return Boolean(env.CI) && env.CI !== "0" && env.CI !== "false";
}

/**
 * Creates the run context of a repository checkout.
 * @param {string} repoRoot - Repository root.
 * @param {import('./main-module.mjs').SpawnFunction} spawn - Process starter.
 * @returns {Context} The context; the file list is read once, on first use.
 */
function createContext(repoRoot, spawn) {
  let cache;
  return {
    root: repoRoot,
    spawn,
    files: () => (cache ||= listFiles(repoRoot, { spawn })),
    exists: (file) => existsSync(join(repoRoot, file)),
    read: (file) => readFileSync(join(repoRoot, file), "utf8"),
  };
}

/**
 * Prints why a tool failed, or notes that a host tool was skipped.
 * @param {Tool} tool - The tool that did not pass.
 * @param {Outcome} outcome - Its result.
 * @param {boolean} skipHostTools - Whether tools missing from this host may be skipped.
 * @param {{ log: (message: string) => void, error: (message: string) => void }} output - Output functions.
 * @returns {boolean} True when the run must fail.
 */
function reportFailure(tool, outcome, skipHostTools, { log, error }) {
  const missingHostTool = outcome.status === "missing" && tool.binary;
  if (missingHostTool && skipHostTools) {
    log(`Skipped ${tool.binary}: not installed and LINT_SKIP_HOST_TOOLS=1 is set.`);
    return false;
  }
  if (missingHostTool) {
    error(
      `${tool.binary} is not installed (${tool.version}). The test image and CI provide it; on a host install it, ` +
        `or set LINT_SKIP_HOST_TOOLS=1 to skip it outside CI.`,
    );
  }
  for (const message of outcome.messages || []) error(message);
  return true;
}

/**
 * Runs the selected lint tools and prints a report.
 * @param {object} [deps] - Overridable inputs and outputs.
 * @param {string[]} [deps.argv] - Arguments: tool names and `--tighten`.
 * @param {string} [deps.repoRoot] - Repository root.
 * @param {import('./main-module.mjs').SpawnFunction} [deps.spawn] - Process starter.
 * @param {Record<string, string | undefined>} [deps.env] - Variables that select CI mode and host-tool skipping.
 * @param {(message: string) => void} [deps.log] - Standard output.
 * @param {(message: string) => void} [deps.error] - Standard error.
 * @returns {number} The process exit code.
 */
export function lintExtra({
  argv = process.argv.slice(2),
  repoRoot = root,
  spawn = spawnProcess,
  env = process.env,
  log = console.log,
  error = console.error,
} = {}) {
  const tighten = argv.includes("--tighten");
  const names = argv.filter((argument) => argument !== "--tighten");
  const unknown = names.filter((name) => !(name in TOOLS));
  if (unknown.length) {
    error(`Unknown lint tool: ${unknown.join(", ")}. Choose from ${Object.keys(TOOLS).join(", ")}.`);
    return 1;
  }
  const skipHostTools = env.LINT_SKIP_HOST_TOOLS === "1" && !isCi(env);
  const context = createContext(repoRoot, spawn);
  let failed = false;
  for (const name of names.length ? names : Object.keys(TOOLS)) {
    log(`Linting ${TOOLS[name].title}`);
    const outcome = TOOLS[name].run(context, { tighten });
    if (outcome.status !== "pass")
      failed = reportFailure(TOOLS[name], outcome, skipHostTools, { log, error }) || failed;
  }
  return failed ? 1 : 0;
}

await runIfEntryPoint(import.meta.url, lintExtra);
