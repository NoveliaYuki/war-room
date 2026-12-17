/**
 * @fileoverview Frontend quality gate. It parses every first-party JavaScript file and fails on syntax errors, local
 * imports that do not resolve, import cycles, undocumented exported APIs, and functions over the complexity or length
 * limit that `lint-exceptions.json` does not record.
 */

import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "@babel/parser";
import { runIfEntryPoint } from "./entryPoint.js";
import { resolveLocalImport } from "./moduleResolution.js";

const defaultRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const defaultScanDirectories = ["public/js", "demo", "tests", "scripts", "../scripts", "../e2e/tests/testdata"];
const defaultStandaloneModules = ["vitest.config.js", "eslint.config.mjs"];
const defaultResolutionOnlyModules = [];
const MAX_COMPLEXITY = 10;
const MAX_FUNCTION_LINES = 60;
const FUNCTION_TYPES = new Set([
  "FunctionDeclaration",
  "FunctionExpression",
  "ArrowFunctionExpression",
  "ObjectMethod",
  "ClassMethod",
  "ClassPrivateMethod",
]);
const DECISION_TYPES = new Set([
  "IfStatement",
  "ForStatement",
  "ForInStatement",
  "ForOfStatement",
  "WhileStatement",
  "DoWhileStatement",
  "CatchClause",
  "ConditionalExpression",
  "LogicalExpression",
]);

/** @typedef {Record<string, any>} AstNode A parsed syntax tree node. */

/**
 * @typedef {object} QualityOptions Where the quality check looks for sources.
 * @property {string} [root] - Frontend directory that relative paths are reported against.
 * @property {string[]} [scanDirectories] - Directories, relative to root, scanned recursively.
 * @property {string[]} [standaloneModules] - Individual files, relative to root, checked as well.
 * @property {string[]} [resolutionOnlyModules] - Files, relative to root, that imports may resolve to without being checked.
 * @property {Exceptions} [exceptions] - Known findings; defaults to the `quality` section of `lint-exceptions.json` in root.
 * @property {string} [exceptionRoot] - Directory that exception keys are relative to; defaults to the parent of root.
 */

/**
 * @typedef {object} Exceptions Functions that exceed a limit today, each mapped to its current measurement.
 * @property {Record<string, number>} [complexity] - Keys are `path:function`; values are the recorded complexity.
 * @property {Record<string, number>} [length] - Keys are `path:function`; values are the recorded line count.
 * @property {{ complexity?: Record<string, string>, length?: Record<string, string> }} [reasons] - Why an exception cannot
 *   be fixed, under the same keys as the exception; a reason without an exception is stale.
 */

/**
 * @typedef {object} Measurement One function that is over a limit.
 * @property {string} path - Path of its file, relative to the exception root.
 * @property {string} reportPath - Path of its file as printed in failure messages.
 * @property {string} name - Function name, or "anonymous function".
 * @property {number} line - First line of the function.
 * @property {number} value - Measured complexity or line count.
 */

/**
 * Recursively lists JavaScript source files below a directory.
 * @param {string} directory - Directory to inspect.
 * @returns {Promise<string[]>} Sorted source file paths.
 */
export async function collectJavaScriptFiles(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const nested = await Promise.all(
    entries.map(async (entry) => {
      const entryPath = path.join(directory, entry.name);
      if (entry.isDirectory()) return collectJavaScriptFiles(entryPath);
      return entry.isFile() && /\.(?:m?js)$/.test(entry.name) ? [entryPath] : [];
    }),
  );
  return nested.flat().sort();
}

/**
 * Visits an AST subtree without entering nested functions.
 * @param {AstNode} node - AST node to visit.
 * @param {(current: AstNode) => void} visitor - Node callback.
 * @param {boolean} [skipNestedFunctions=false] - Whether to omit nested functions.
 * @param {boolean} [isRoot=true] - Whether the current node is the initial node.
 */
export function visitNode(node, visitor, skipNestedFunctions = false, isRoot = true) {
  if (shouldSkipNode(node, skipNestedFunctions, isRoot)) return;
  if (typeof node.type === "string") visitor(node);
  visitChildren(node, visitor, skipNestedFunctions);
}

function shouldSkipNode(node, skipNestedFunctions, isRoot) {
  if (!node || typeof node !== "object") return true;
  return skipNestedFunctions && !isRoot && FUNCTION_TYPES.has(node.type);
}

function visitChildren(node, visitor, skipNestedFunctions) {
  for (const [key, value] of Object.entries(node)) {
    if (isAstMetadata(key)) continue;
    visitNodeValue(value, visitor, skipNestedFunctions);
  }
}

function isAstMetadata(key) {
  return ["loc", "start", "end", "leadingComments", "trailingComments", "innerComments", "comments"].includes(key);
}

function visitNodeValue(value, visitor, skipNestedFunctions) {
  if (Array.isArray(value)) {
    value.forEach((child) => visitNode(child, visitor, skipNestedFunctions, false));
    return;
  }
  if (value && typeof value === "object") visitNode(value, visitor, skipNestedFunctions, false);
}

/**
 * Computes McCabe cyclomatic complexity for one function body.
 * @param {AstNode} fn - Function AST node.
 * @returns {number} Complexity score, starting at one.
 */
export function calculateComplexity(fn) {
  let complexity = 1;
  visitNode(
    fn.body,
    (node) => {
      if (DECISION_TYPES.has(node.type)) complexity += 1;
      if (node.type === "SwitchCase" && node.test !== null) complexity += 1;
    },
    true,
  );
  return complexity;
}

/**
 * Returns whether an AST node has an attached JSDoc block.
 * @param {AstNode} node - AST node to inspect.
 * @returns {boolean} True when a JSDoc block is attached.
 */
function hasJsDoc(node) {
  return (node.leadingComments || []).some(
    (comment) => comment.type === "CommentBlock" && comment.value.startsWith("*"),
  );
}

/**
 * Finds exported declarations whose public API lacks JSDoc.
 * @param {AstNode} ast - Parsed JavaScript AST.
 * @returns {string[]} Names of undocumented exported APIs.
 */
export function findUndocumentedExports(ast) {
  const declarations = collectTopLevelDeclarations(ast);
  const undocumented = [];
  for (const statement of ast.program.body) {
    if (statement.type === "ExportDefaultDeclaration") recordDefaultExport(statement, undocumented);
    if (statement.type === "ExportNamedDeclaration") recordNamedExports(statement, declarations, undocumented);
  }
  return undocumented;
}

function collectTopLevelDeclarations(ast) {
  const declarations = new Map();
  for (const statement of ast.program.body) {
    const declaration = statement.type.startsWith("Export") ? statement.declaration : statement;
    if (declaration) registerDeclaration(declarations, declaration);
  }
  return declarations;
}

function registerDeclaration(declarations, declaration) {
  if (declaration.type === "FunctionDeclaration" || declaration.type === "ClassDeclaration") {
    if (declaration.id) declarations.set(declaration.id.name, declaration);
    return;
  }
  if (declaration.type === "VariableDeclaration") {
    for (const item of declaration.declarations) {
      if (item.id.type === "Identifier") declarations.set(item.id.name, item);
    }
  }
}

function recordDefaultExport(statement, undocumented) {
  if (!isDocumented(statement, statement.declaration)) undocumented.push("default export");
}

function recordNamedExports(statement, declarations, undocumented) {
  if (statement.declaration) recordExportDeclaration(statement, statement.declaration, undocumented);
  if (statement.specifiers.length) recordExportSpecifiers(statement, declarations, undocumented);
}

function recordExportDeclaration(statement, declaration, undocumented) {
  if (declaration.type === "VariableDeclaration") {
    recordVariableExports(statement, declaration, undocumented);
  } else if (!isDocumented(statement, declaration)) {
    undocumented.push(declaration.id?.name || "exported declaration");
  }
}

function recordVariableExports(statement, declaration, undocumented) {
  for (const item of declaration.declarations) {
    const publicName = item.id.type === "Identifier" ? item.id.name : "exported value";
    if (!isDocumented(statement, declaration, item)) undocumented.push(publicName);
  }
}

function recordExportSpecifiers(statement, declarations, undocumented) {
  for (const specifier of statement.specifiers) {
    const localName = specifier.local.name;
    const declaration = declarations.get(localName);
    if (declaration && !isDocumented(declaration, statement)) {
      undocumented.push(specifier.exported.name || localName);
    }
  }
}

function isDocumented(...nodes) {
  return nodes.some((node) => node && hasJsDoc(node));
}

/**
 * Returns relative ES module import paths from one parsed source file.
 * @param {AstNode} ast - Parsed JavaScript AST.
 * @returns {string[]} Static, re-export and dynamic import specifiers that start with a dot.
 */
export function collectLocalImports(ast) {
  const imports = [];
  for (const statement of ast.program.body) {
    if (statement.type === "ImportDeclaration" && statement.source.value.startsWith(".")) {
      imports.push(statement.source.value);
    }
    if (
      (statement.type === "ExportNamedDeclaration" || statement.type === "ExportAllDeclaration") &&
      statement.source?.value.startsWith(".")
    ) {
      imports.push(statement.source.value);
    }
  }
  visitNode(ast, (node) => {
    if (node.type === "ImportExpression" && node.source.type === "StringLiteral" && node.source.value.startsWith(".")) {
      imports.push(node.source.value);
    }
  });
  return imports;
}

/**
 * Reports cycles in the frontend's directed module dependency graph.
 * @param {Map<string, string[]>} graph - Absolute file path mapped to the files it imports.
 * @param {string} [root] - Directory that reported paths are relative to.
 * @returns {string[]} One "a -> b -> a" description per distinct cycle.
 */
export function findImportCycles(graph, root = defaultRoot) {
  const states = new Map();
  const stack = [];
  const cycles = new Set();

  function visit(file) {
    if (states.get(file) === 2) return;
    if (states.get(file) === 1) {
      const cycleStart = stack.indexOf(file);
      cycles.add([...stack.slice(cycleStart), file].map((entry) => path.relative(root, entry)).join(" -> "));
      return;
    }
    states.set(file, 1);
    stack.push(file);
    for (const dependency of graph.get(file) || []) visit(dependency);
    stack.pop();
    states.set(file, 2);
  }

  for (const file of graph.keys()) visit(file);
  return [...cycles];
}

function parseSource(source, relativePath) {
  try {
    return { ast: parse(source, { sourceType: "module", sourceFilename: relativePath }) };
  } catch (error) {
    return { failure: `${relativePath}:${error.loc?.line || 1}:${error.loc?.column || 0} syntax: ${error.message}` };
  }
}

/**
 * Lists every function in a syntax tree, nested ones included, with the node that holds it.
 * @param {AstNode} ast - Parsed JavaScript AST.
 * @returns {{ node: AstNode, parent: AstNode }[]} Functions in source order.
 */
export function collectFunctions(ast) {
  const found = [];
  const walk = (node, parent) => {
    if (Array.isArray(node)) {
      node.forEach((child) => walk(child, parent));
      return;
    }
    if (!node || typeof node !== "object") return;
    const isNode = typeof node.type === "string";
    if (isNode && FUNCTION_TYPES.has(node.type)) found.push({ node, parent });
    for (const [key, value] of Object.entries(node)) {
      if (!isAstMetadata(key)) walk(value, isNode ? node : parent);
    }
  };
  walk(ast.program, ast);
  return found;
}

/**
 * Names the variable, property or assignment target that holds a function.
 * @param {AstNode} parent - Node that holds the function.
 * @returns {string | undefined} The name, when the holder has one.
 */
function holderName(parent) {
  switch (parent.type) {
    case "VariableDeclarator":
      return parent.id.name;
    case "ObjectProperty":
    case "ClassProperty":
      return parent.key?.name;
    case "AssignmentExpression":
      return parent.left.property?.name || parent.left.name;
    default:
      return undefined;
  }
}

/**
 * Names a test callback after the call that receives it.
 * @param {AstNode} parent - Node that holds the function.
 * @returns {string | undefined} `it("title")` for a call such as `it("title", () => {})`.
 */
function callbackName(parent) {
  if (parent.type !== "CallExpression" || parent.callee.type !== "Identifier") return undefined;
  const title = parent.arguments[0];
  return title?.type === "StringLiteral" ? `${parent.callee.name}("${title.value}")` : undefined;
}

/**
 * Names a function for reports and exception keys.
 * @param {AstNode} node - Function node.
 * @param {AstNode} parent - Node that holds the function.
 * @returns {string} Its own name, the name it is assigned to, `it("title")` for a test callback, or "anonymous function".
 */
export function functionName(node, parent) {
  return node.id?.name || node.key?.name || holderName(parent) || callbackName(parent) || "anonymous function";
}

/**
 * Returns whether a function is the callback of `describe(...)`, `describe.skip(...)` or `describe.each(...)(...)`.
 * @param {AstNode} parent - Node that holds the function.
 * @returns {boolean} True for a test suite callback, which only groups tests and is exempt from the length limit.
 */
function isSuiteCallback(parent) {
  if (parent.type !== "CallExpression") return false;
  let callee = parent.callee;
  while (callee.type === "CallExpression" || callee.type === "MemberExpression") {
    callee = callee.type === "CallExpression" ? callee.callee : callee.object;
  }
  return callee.type === "Identifier" && callee.name === "describe";
}

/**
 * Finds the lines of a source that hold code, which excludes blank lines and lines with only comments.
 * @param {string} source - Source text.
 * @param {AstNode[]} comments - Comment nodes of the parsed source.
 * @returns {boolean[]} Indexed by line number minus one.
 */
export function findCodeLines(source, comments) {
  let masked = "";
  let position = 0;
  for (const comment of comments) {
    masked += source.slice(position, comment.start) + source.slice(comment.start, comment.end).replace(/[^\n]/g, " ");
    position = comment.end;
  }
  masked += source.slice(position);
  return masked.split("\n").map((line) => /\S/.test(line));
}

/**
 * Collects the functions of one file that are over the complexity or length limit.
 * @param {AstNode} ast - Parsed JavaScript AST.
 * @param {string} source - Source text of the file.
 * @returns {{ complexity: Omit<Measurement, "path" | "reportPath">[], length: Omit<Measurement, "path" | "reportPath">[] }} Functions over each limit.
 */
export function findOversizedFunctions(ast, source) {
  const codeLines = findCodeLines(source, ast.comments || []);
  const result = { complexity: [], length: [] };
  for (const { node, parent } of collectFunctions(ast)) {
    const line = node.loc?.start.line || 1;
    const name = functionName(node, parent);
    const complexity = calculateComplexity(node);
    if (complexity > MAX_COMPLEXITY) result.complexity.push({ name, line, value: complexity });
    const lines = codeLines.slice(line - 1, node.loc?.end.line || line).filter(Boolean).length;
    if (lines > MAX_FUNCTION_LINES && !isSuiteCallback(parent)) result.length.push({ name, line, value: lines });
  }
  return result;
}

/**
 * Compares the functions over a limit with the recorded exceptions.
 * @param {object} limit - The limit being checked.
 * @param {string} limit.label - Measure name used in messages, such as "complexity".
 * @param {string} limit.unit - Unit printed after the measure, such as "" or " lines".
 * @param {number} limit.max - The limit.
 * @param {Measurement[]} measured - Every function over the limit.
 * @param {Record<string, number>} recorded - Exceptions keyed by `path:function`.
 * @returns {string[]} Failure messages.
 */
export function checkLimit({ label, unit, max }, measured, recorded) {
  const failures = [];
  const worst = new Map();
  for (const item of measured) {
    const key = `${item.path}:${item.name}`;
    const allowed = recorded[key];
    const previous = worst.get(key);
    if (!previous || item.value > previous) worst.set(key, item.value);
    if (allowed === undefined) {
      failures.push(`${item.reportPath}:${item.line}: ${item.name} ${label} ${item.value}${unit} exceeds ${max}`);
    } else if (item.value > allowed) {
      failures.push(
        `${item.reportPath}:${item.line}: ${item.name} ${label} ${item.value}${unit} exceeds its recorded exception of ${allowed}`,
      );
    }
  }
  for (const [key, allowed] of Object.entries(recorded)) {
    const actual = worst.get(key);
    if (actual === undefined) {
      failures.push(`stale ${label} exception "${key}": the function is within ${max} or no longer exists; remove it`);
    } else if (actual < allowed) {
      failures.push(`stale ${label} exception "${key}": recorded ${allowed} but measured ${actual}; lower it`);
    }
  }
  return failures;
}

function resolveDependencies(ast, file, relativePath, sourceFiles) {
  const dependencies = [];
  const failures = [];
  for (const specifier of collectLocalImports(ast)) {
    const dependency = resolveLocalImport(file, specifier, sourceFiles);
    if (dependency) {
      dependencies.push(dependency);
    } else {
      failures.push(`${relativePath}: local import "${specifier}" does not resolve to a JavaScript module`);
    }
  }
  return { dependencies, failures };
}

async function checkFile(file, root, sourceFiles, exceptionRoot) {
  const relativePath = path.relative(root, file);
  const source = await readFile(file, "utf8");
  const parsed = parseSource(source, relativePath);
  if (!parsed.ast) return { failures: [parsed.failure], dependencies: null, oversized: { complexity: [], length: [] } };
  const undocumented = findUndocumentedExports(parsed.ast).map(
    (name) => `${relativePath}: exported API "${name}" is missing JSDoc`,
  );
  const resolved = resolveDependencies(parsed.ast, file, relativePath, sourceFiles);
  const exceptionPath = path.relative(exceptionRoot, file).split(path.sep).join("/");
  const oversized = findOversizedFunctions(parsed.ast, source);
  for (const list of Object.values(oversized)) {
    for (const item of list) Object.assign(item, { path: exceptionPath, reportPath: relativePath });
  }
  return { failures: [...undocumented, ...resolved.failures], dependencies: resolved.dependencies, oversized };
}

/**
 * Reports the reasons that no longer belong to a recorded exception.
 * @param {Exceptions} exceptions - The `quality` section of `lint-exceptions.json`.
 * @returns {string[]} Failure messages.
 */
export function checkReasons(exceptions) {
  const failures = [];
  for (const label of ["complexity", "length"]) {
    for (const key of Object.keys(exceptions.reasons?.[label] || {})) {
      if (exceptions[label]?.[key] === undefined)
        failures.push(`stale ${label} reason "${key}": no exception is recorded for it; remove it`);
    }
  }
  return failures;
}

/**
 * Reads the `quality` section of `lint-exceptions.json`.
 * @param {string} root - Frontend directory that holds the file.
 * @returns {Promise<Exceptions>} The recorded exceptions, or none when the file does not exist.
 */
async function readExceptions(root) {
  try {
    return JSON.parse(await readFile(path.join(root, "lint-exceptions.json"), "utf8")).quality || {};
  } catch (error) {
    if (error.code === "ENOENT") return {};
    throw error;
  }
}

/**
 * Parses source files and collects syntax, import, complexity, function length, cycle and exported API documentation failures.
 * @param {QualityOptions} [options] - Source locations; defaults to the frontend checkout.
 * @returns {Promise<{ failures: string[], fileCount: number }>} Failure messages and the number of files checked.
 */
export async function runQualityChecks(options = {}) {
  const {
    root = defaultRoot,
    scanDirectories = defaultScanDirectories,
    standaloneModules = defaultStandaloneModules,
    resolutionOnlyModules = defaultResolutionOnlyModules,
    exceptionRoot = path.dirname(root),
  } = options;
  const exceptions = options.exceptions || (await readExceptions(root));
  const scanned = await Promise.all(
    scanDirectories.map((directory) => collectJavaScriptFiles(path.join(root, directory))),
  );
  const files = [...scanned.flat(), ...standaloneModules.map((modulePath) => path.join(root, modulePath))].sort();
  const sourceFiles = new Set([...files, ...resolutionOnlyModules.map((modulePath) => path.join(root, modulePath))]);
  const failures = [];
  const graph = new Map();
  const complexity = [];
  const length = [];
  for (const file of files) {
    const result = await checkFile(file, root, sourceFiles, exceptionRoot);
    failures.push(...result.failures);
    complexity.push(...result.oversized.complexity);
    length.push(...result.oversized.length);
    if (result.dependencies) graph.set(file, result.dependencies);
  }
  for (const cycle of findImportCycles(graph, root)) failures.push(`cyclic frontend imports: ${cycle}`);
  failures.push(
    ...checkLimit({ label: "complexity", unit: "", max: MAX_COMPLEXITY }, complexity, exceptions.complexity || {}),
    ...checkLimit({ label: "length", unit: " lines", max: MAX_FUNCTION_LINES }, length, exceptions.length || {}),
    ...checkReasons(exceptions),
  );
  return { failures, fileCount: files.length };
}

/**
 * Runs the quality checks, prints the outcome and sets a failing exit code when any check fails.
 * @param {QualityOptions} [options] - Source locations; defaults to the frontend checkout.
 * @returns {Promise<void>} Resolves after the report is written.
 */
export async function main(options = {}) {
  const { failures, fileCount } = await runQualityChecks(options);
  if (failures.length) {
    process.stderr.write(`${failures.join("\n")}\n`);
    process.exitCode = 1;
    return;
  }
  process.stdout.write(
    `Frontend quality checks passed for ${fileCount} JavaScript files; complexity limit ${MAX_COMPLEXITY}; function length limit ${MAX_FUNCTION_LINES} lines.\n`,
  );
}

await runIfEntryPoint(import.meta.url, main);
