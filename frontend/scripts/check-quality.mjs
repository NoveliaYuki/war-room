import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "@babel/parser";
import { runIfEntryPoint } from "./entryPoint.js";
import { resolveLocalImport } from "./moduleResolution.js";

const defaultRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const defaultScanDirectories = ["public/js", "tests", "scripts", "../scripts"];
const defaultStandaloneModules = [
  "demo/inactiveWaiting.js",
  "demo/data/localize.js",
  "demo/data/text.js",
  "vitest.config.js",
];
const defaultResolutionOnlyModules = [
  "demo/demoStore.js",
  "demo/data/jobs.js",
  "demo/data/meetingDates.js",
  "demo/data/technologies.js",
  "demo/fileStore.js",
  "demo/logoStore.js",
];
const MAX_COMPLEXITY = 10;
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
  return ["loc", "start", "end", "leadingComments", "trailingComments"].includes(key);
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

function findComplexityFailures(ast, relativePath) {
  const failures = [];
  visitNode(ast, (node) => {
    if (!FUNCTION_TYPES.has(node.type)) return;
    const complexity = calculateComplexity(node);
    if (complexity <= MAX_COMPLEXITY) return;
    const line = node.loc?.start.line || 1;
    const name = node.id?.name || node.key?.name || "anonymous function";
    failures.push(`${relativePath}:${line}: ${name} complexity ${complexity} exceeds ${MAX_COMPLEXITY}`);
  });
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

async function checkFile(file, root, sourceFiles) {
  const relativePath = path.relative(root, file);
  const parsed = parseSource(await readFile(file, "utf8"), relativePath);
  if (!parsed.ast) return { failures: [parsed.failure], dependencies: null };
  const undocumented = findUndocumentedExports(parsed.ast).map(
    (name) => `${relativePath}: exported API "${name}" is missing JSDoc`,
  );
  const resolved = resolveDependencies(parsed.ast, file, relativePath, sourceFiles);
  return {
    failures: [...undocumented, ...resolved.failures, ...findComplexityFailures(parsed.ast, relativePath)],
    dependencies: resolved.dependencies,
  };
}

/**
 * Parses source files and collects syntax, import, complexity, cycle and exported API documentation failures.
 * @param {QualityOptions} [options] - Source locations; defaults to the frontend checkout.
 * @returns {Promise<{ failures: string[], fileCount: number }>} Failure messages and the number of files checked.
 */
export async function runQualityChecks(options = {}) {
  const {
    root = defaultRoot,
    scanDirectories = defaultScanDirectories,
    standaloneModules = defaultStandaloneModules,
    resolutionOnlyModules = defaultResolutionOnlyModules,
  } = options;
  const scanned = await Promise.all(
    scanDirectories.map((directory) => collectJavaScriptFiles(path.join(root, directory))),
  );
  const files = [...scanned.flat(), ...standaloneModules.map((modulePath) => path.join(root, modulePath))].sort();
  const sourceFiles = new Set([...files, ...resolutionOnlyModules.map((modulePath) => path.join(root, modulePath))]);
  const failures = [];
  const graph = new Map();
  for (const file of files) {
    const result = await checkFile(file, root, sourceFiles);
    failures.push(...result.failures);
    if (result.dependencies) graph.set(file, result.dependencies);
  }
  for (const cycle of findImportCycles(graph, root)) failures.push(`cyclic frontend imports: ${cycle}`);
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
    `Frontend quality checks passed for ${fileCount} JavaScript files; complexity limit ${MAX_COMPLEXITY}.\n`,
  );
}

await runIfEntryPoint(import.meta.url, main);
