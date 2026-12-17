/**
 * @fileoverview Unit tests for the frontend quality check: source collection, complexity and length limits, exceptions, module
 * cycles, and the command line report.
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { parse } from "@babel/parser";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import {
  calculateComplexity,
  checkLimit,
  checkReasons,
  collectFunctions,
  collectJavaScriptFiles,
  collectLocalImports,
  findCodeLines,
  findImportCycles,
  findOversizedFunctions,
  findUndocumentedExports,
  functionName,
  main,
  runQualityChecks,
  visitNode,
} from "../../scripts/check-quality.mjs";
import { createTempTree, removeTempTrees } from "./tempTree.js";

/**
 * Parses module source text into a syntax tree.
 * @param {string} source - Module source text.
 * @returns {import("@babel/parser").ParseResult<any>} Parsed module.
 */
function parseModule(source) {
  return parse(source, { sourceType: "module" });
}

/**
 * Writes a source tree to a temporary directory and runs the quality check over it.
 * @param {Record<string, string>} files - Source tree to check, keyed by relative path.
 * @param {Partial<import("../../scripts/check-quality.mjs").QualityOptions>} [options] - Option overrides.
 * @returns {Promise<{ root: string, failures: string[], fileCount: number }>} Check outcome and the tree root.
 */
async function checkTree(files, options = {}) {
  const root = await createTempTree(files);
  const result = await runQualityChecks({
    root,
    exceptionRoot: root,
    exceptions: {},
    scanDirectories: ["src"],
    standaloneModules: [],
    resolutionOnlyModules: [],
    ...options,
  });
  return { root, ...result };
}

/**
 * Generates a function body with a fixed number of decision points.
 * @param {number} decisions - Number of if statements to generate.
 * @returns {string} A function body with that many decisions.
 */
function decisionBody(decisions) {
  return Array.from({ length: decisions }, (_, index) => `if (value === ${index}) count += 1;`).join("\n");
}

describe("quality check source collection", () => {
  afterEach(removeTempTrees);

  it("lists nested JavaScript and module files in sorted order and ignores other files", async () => {
    const root = await createTempTree({
      "b.js": "",
      "a.mjs": "",
      "notes.md": "",
      "data.json": "",
      "types.ts": "",
      "nested/deep/c.js": "",
      "nested/d.mjs": "",
    });

    const files = await collectJavaScriptFiles(root);

    expect(files.map((file) => file.slice(root.length + 1))).toEqual([
      "a.mjs",
      "b.js",
      "nested/d.mjs",
      "nested/deep/c.js",
    ]);
  });

  it("counts standalone modules next to the scanned directories", async () => {
    const { failures, fileCount } = await checkTree(
      { "src/a.js": "export {};", "config.js": "export {};" },
      { standaloneModules: ["config.js"] },
    );

    expect(fileCount).toBe(2);
    expect(failures).toEqual([]);
  });

  it("passes a clean source tree", async () => {
    const { failures, fileCount } = await checkTree({
      "src/a.js": "/** Adds one. */\nexport function addOne(value) { return value + 1; }",
      "src/b.js":
        'import { addOne } from "./a.js";\n/** Doubles. */\nexport const double = (value) => addOne(value) + value;',
    });

    expect(failures).toEqual([]);
    expect(fileCount).toBe(2);
  });

  it("checks the frontend sources of this repository", async () => {
    const { failures, fileCount } = await runQualityChecks();

    expect(failures).toEqual([]);
    expect(fileCount).toBeGreaterThan(100);
  });
});

describe("quality check failures", () => {
  afterEach(removeTempTrees);

  it("reports a syntax error with its position and keeps checking the other files", async () => {
    const { failures } = await checkTree({
      "src/broken.js": "export const = ;",
      "src/other.js": "export const value = 1;",
    });

    expect(failures).toHaveLength(2);
    expect(failures[0]).toMatch(/^src\/broken\.js:1:\d+ syntax: /);
    expect(failures[1]).toBe('src/other.js: exported API "value" is missing JSDoc');
  });

  it("reports local imports that resolve to no module", async () => {
    const { failures } = await checkTree({
      "src/a.js": 'import "./missing.js";\nimport("./lazy.js");\nexport {};',
    });

    expect(failures).toEqual([
      'src/a.js: local import "./missing.js" does not resolve to a JavaScript module',
      'src/a.js: local import "./lazy.js" does not resolve to a JavaScript module',
    ]);
  });

  it("resolves extensionless and directory imports to scanned modules", async () => {
    const { failures } = await checkTree({
      "src/a.js": 'import "./b";\nimport "./folder";\nexport {};',
      "src/b.js": "export {};",
      "src/folder/index.js": "export {};",
    });

    expect(failures).toEqual([]);
  });

  it("accepts imports of resolution-only modules without checking their contents", async () => {
    const { failures } = await checkTree(
      { "src/a.js": 'import "../outside.js";\nexport {};', "outside.js": "export const = ;" },
      { resolutionOnlyModules: ["outside.js"] },
    );

    expect(failures).toEqual([]);
  });

  it("reports an import cycle once, from the first file that reaches it", async () => {
    const { failures } = await checkTree({
      "src/a.js": 'import "./b.js";\nexport {};',
      "src/b.js": 'import "./c.js";\nexport {};',
      "src/c.js": 'import "./a.js";\nexport {};',
    });

    expect(failures).toEqual(["cyclic frontend imports: src/a.js -> src/b.js -> src/c.js -> src/a.js"]);
  });

  it("does not treat shared dependencies as a cycle", async () => {
    const { failures } = await checkTree({
      "src/a.js": 'import "./b.js";\nimport "./c.js";\nexport {};',
      "src/b.js": 'import "./d.js";\nexport {};',
      "src/c.js": 'import "./d.js";\nexport {};',
      "src/d.js": "export {};",
    });

    expect(failures).toEqual([]);
  });

  it.each([
    [
      "a function declaration",
      `function branchy(value) { let count = 0;\n${decisionBody(10)}\nreturn count; }\nexport {};`,
      "branchy complexity 11",
    ],
    [
      "an object method",
      `const holder = { branchy(value) { let count = 0;\n${decisionBody(10)}\nreturn count; } };\nexport { holder };`,
      "branchy complexity 11",
    ],
    [
      "an anonymous arrow function",
      `export default (value) => { let count = 0;\n${decisionBody(10)}\nreturn count; };`,
      "anonymous function complexity 11",
    ],
    [
      "a class method",
      `class Box { branchy(value) { let count = 0;\n${decisionBody(10)}\nreturn count; } }\nexport { Box };`,
      "branchy complexity 11",
    ],
  ])("reports %s above the complexity limit", async (_label, source, expected) => {
    const { failures } = await checkTree({ "src/a.js": `/** Documented. */\n${source}` });

    const complexityFailures = failures.filter((failure) => failure.includes("complexity"));
    expect(complexityFailures).toEqual([expect.stringContaining(expected)]);
    expect(complexityFailures[0]).toMatch(/^src\/a\.js:\d+: /);
  });

  it("accepts a function at exactly the complexity limit", async () => {
    const { failures } = await checkTree({
      "src/a.js": `/** Documented. */\nexport function limit(value) { let count = 0;\n${decisionBody(9)}\nreturn count; }`,
    });

    expect(failures).toEqual([]);
  });

  it("reports every exported API without documentation", async () => {
    const { failures } = await checkTree({
      "src/a.js": "export function a() {}\nexport const b = 1;\nexport default class {}",
    });

    expect(failures).toEqual([
      'src/a.js: exported API "a" is missing JSDoc',
      'src/a.js: exported API "b" is missing JSDoc',
      'src/a.js: exported API "default export" is missing JSDoc',
    ]);
  });
});

describe("exported API documentation", () => {
  it.each([
    ["an undocumented function", "export function run() {}", ["run"]],
    ["a documented function", "/** Runs. */\nexport function run() {}", []],
    ["a function with an ordinary block comment", "/* not docs */\nexport function run() {}", ["run"]],
    ["a function with a line comment", "// not docs\nexport function run() {}", ["run"]],
    ["an undocumented class", "export class Box {}", ["Box"]],
    ["a documented class", "/** A box. */\nexport class Box {}", []],
    ["an undocumented constant", "export const limit = 1;", ["limit"]],
    ["a documented constant", "/** The limit. */\nexport const limit = 1;", []],
    ["several constants in one statement", "export const a = 1, b = 2;", ["a", "b"]],
    ["a destructured constant", "export const { first } = source;", ["exported value"]],
    ["an undocumented default function", "export default function () {}", ["default export"]],
    ["a documented default function", "/** Default. */\nexport default function () {}", []],
    ["an undocumented default expression", "export default 5;", ["default export"]],
    ["an undocumented export specifier", "function run() {}\nexport { run };", ["run"]],
    ["a documented declaration exported by specifier", "/** Runs. */\nfunction run() {}\nexport { run };", []],
    ["a documented export specifier", "function run() {}\n/** Exported. */\nexport { run };", []],
    ["a renamed export specifier", "function run() {}\nexport { run as go };", ["go"]],
    ["an exported class by specifier", "class Box {}\nexport { Box };", ["Box"]],
    ["an exported constant by specifier", "const limit = 1;\nexport { limit };", ["limit"]],
    ["a constant exported by a documented specifier", "const limit = 1;\n/** Limit. */\nexport { limit };", []],
    ["a re-exported import", 'import { run } from "./run.js";\nexport { run };', []],
    ["a re-export from another module", 'export { run } from "./run.js";\nexport * from "./all.js";', []],
    ["a destructured local exported by specifier", "const { first } = source;\nexport { first };", []],
    ["a statement that is not an export", "function run() {}", []],
  ])("handles %s", (_label, source, expected) => {
    expect(findUndocumentedExports(parseModule(source))).toEqual(expected);
  });
});

describe("local import collection", () => {
  it("collects relative static, re-export and dynamic imports only", () => {
    const ast = parseModule(
      [
        'import a from "./a.js";',
        'import b from "../b.js";',
        'import vitest from "vitest";',
        'export { c } from "./c.js";',
        'export * from "./d.js";',
        'export { e } from "pkg";',
        "export const local = 1;",
        'const lazy = import("./e.js?variant");',
        'const external = import("pkg");',
        "const computed = import(`./${name}.js`);",
        "const dynamic = import(path);",
      ].join("\n"),
    );

    expect(collectLocalImports(ast)).toEqual(["./a.js", "../b.js", "./c.js", "./d.js", "./e.js?variant"]);
  });
});

describe("complexity calculation", () => {
  /**
   * Measures the complexity of a function with the given body.
   * @param {string} body - Function body source.
   * @returns {number} Complexity of a function with that body.
   */
  function complexityOf(body) {
    return calculateComplexity(parseModule(`function f(a, b, list) { ${body} }`).program.body[0]);
  }

  it("scores a straight-line function as one", () => {
    expect(complexityOf("return a;")).toBe(1);
  });

  it.each([
    ["if", "if (a) return 1;"],
    ["for", "for (let i = 0; i < 2; i += 1) a += i;"],
    ["for-in", "for (const key in list) a += key;"],
    ["for-of", "for (const item of list) a += item;"],
    ["while", "while (a) a -= 1;"],
    ["do-while", "do { a -= 1; } while (a);"],
    ["catch", "try { a(); } catch (error) { b(); }"],
    ["conditional", "return a ? 1 : 2;"],
    ["logical and", "return a && b;"],
    ["logical or", "return a || b;"],
    ["nullish", "return a ?? b;"],
  ])("counts one decision for %s", (_label, body) => {
    expect(complexityOf(body)).toBe(2);
  });

  it("counts switch cases but not the default case", () => {
    expect(complexityOf("switch (a) { case 1: return 1; case 2: return 2; default: return 3; }")).toBe(3);
  });

  it("ignores decisions inside nested functions", () => {
    expect(complexityOf("const inner = () => { if (a) return 1; return a ? 2 : 3; }; return inner;")).toBe(1);
  });

  it("includes decisions in nested blocks of the function itself", () => {
    expect(complexityOf("if (a) { if (b) { return a && b; } }")).toBe(4);
  });
});

describe("syntax tree visiting", () => {
  it("visits nested nodes and array children", () => {
    const ast = parseModule("export const value = [1, 2];");
    const types = [];

    visitNode(ast, (node) => types.push(node.type));

    expect(types).toContain("NumericLiteral");
    expect(types).toContain("ArrayExpression");
  });

  it("ignores missing and primitive nodes", () => {
    const visitor = vi.fn();

    visitNode(null, visitor);
    visitNode(undefined, visitor);

    expect(visitor).not.toHaveBeenCalled();
  });
});

describe("import cycle detection", () => {
  it("returns nothing for an acyclic graph", () => {
    expect(
      findImportCycles(
        new Map([
          ["/r/a.js", ["/r/b.js"]],
          ["/r/b.js", []],
        ]),
        "/r",
      ),
    ).toEqual([]);
  });

  it("describes a self import", () => {
    expect(findImportCycles(new Map([["/r/a.js", ["/r/a.js"]]]), "/r")).toEqual(["a.js -> a.js"]);
  });

  it("ignores dependencies that were not scanned", () => {
    expect(findImportCycles(new Map([["/r/a.js", ["/r/unscanned.js"]]]), "/r")).toEqual([]);
  });

  it("reports separate cycles separately", () => {
    const graph = new Map([
      ["/r/a.js", ["/r/b.js"]],
      ["/r/b.js", ["/r/a.js"]],
      ["/r/c.js", ["/r/d.js"]],
      ["/r/d.js", ["/r/c.js"]],
    ]);

    expect(findImportCycles(graph, "/r")).toEqual(["a.js -> b.js -> a.js", "c.js -> d.js -> c.js"]);
  });
});

/**
 * Generates a function body made of statements that each take one line.
 * @param {number} lines - Number of statements to generate.
 * @returns {string} A function body with that many code lines.
 */
function longBody(lines) {
  return Array.from({ length: lines }, (_, index) => `values.push(${index});`).join("\n");
}

describe("function length", () => {
  afterEach(removeTempTrees);

  it("reports a function over 60 lines and accepts one of exactly 60", async () => {
    const { failures } = await checkTree({
      "src/a.js": `/** Exactly at the limit. */\nexport function limit(values) {\n${longBody(58)}\n}\n/** Over. */\nexport function over(values) {\n${longBody(59)}\n}`,
    });

    expect(failures).toEqual(["src/a.js:63: over length 61 lines exceeds 60"]);
  });

  it("does not count blank lines or lines with only comments", async () => {
    const padding = `\n// comment\n\n/* block\n   comment */\n`.repeat(20);
    const { failures } = await checkTree({
      "src/a.js": `/** Padded. */\nexport function padded(values) {\n${longBody(57)}${padding}\nreturn values; // trailing comment\n}`,
    });

    expect(failures).toEqual([]);
  });

  it.each([
    ["describe", "describe"],
    ["describe.skip", "describe.skip"],
    ["describe.each", "describe.each([1])"],
  ])("exempts the callback of %s", async (_label, callee) => {
    const { failures } = await checkTree({
      "src/a.test.js": `${callee}("suite", () => {\nconst values = [];\n${longBody(70)}\n});\nexport {};`,
    });

    expect(failures).toEqual([]);
  });

  it("names a long test callback after its call", async () => {
    const { failures } = await checkTree({
      "src/a.test.js": `it("does a lot", () => {\nconst values = [];\n${longBody(70)}\n});\nexport {};`,
    });

    expect(failures).toEqual(['src/a.test.js:1: it("does a lot") length 73 lines exceeds 60']);
  });

  it("measures the lines of code in a source", () => {
    const source = "a;\n\n// note\n/* one\ntwo */ b;\nc; /* tail */\n  \n";
    const lines = findCodeLines(source, parseModule(source).comments || []);

    expect(lines).toEqual([true, false, false, false, true, true, false, false]);
  });

  it("returns the oversized functions of a source", () => {
    const source = `function big(a) { ${decisionBody(10)} }\nconst small = () => 1;`;

    const result = findOversizedFunctions(parseModule(source), source);

    expect(result).toEqual({ complexity: [{ name: "big", line: 1, value: 11 }], length: [] });
  });
});

describe("function names", () => {
  /**
   * Names the last function of a module.
   * @param {string} source - Module source with one function of interest.
   * @returns {string} Name of the last function in the source.
   */
  function nameOf(source) {
    const functions = collectFunctions(parseModule(source));
    const { node, parent } = functions[functions.length - 1];
    return functionName(node, parent);
  }

  it.each([
    ["a declaration", "function declared() {}", "declared"],
    ["a variable", "const assigned = () => {};", "assigned"],
    ["an object property", "const o = { prop: () => {} };", "prop"],
    ["an object method", "const o = { method() {} };", "method"],
    ["a class property", "class A { field = () => {}; }", "field"],
    ["a member assignment", "target.member = function () {};", "member"],
    ["a plain assignment", "let target; target = () => {};", "target"],
    ["a test callback", 'it("works", () => {});', 'it("works")'],
    ["an argument without a title", "run(() => {});", "anonymous function"],
    ["a computed property", 'const o = { ["a" + b]: () => {} };', "anonymous function"],
    ["a call with a dynamic title", "it(title, () => {});", "anonymous function"],
    ["a member call", 'obj.it("x", () => {});', "anonymous function"],
    ["a returned function", "export default function () {}", "anonymous function"],
  ])("names %s", (_label, source, expected) => {
    expect(nameOf(source)).toBe(expected);
  });

  it("lists nested functions with the node that holds them", () => {
    const functions = collectFunctions(parseModule("function outer() { const inner = () => {}; }"));

    expect(functions.map(({ node, parent }) => [node.type, parent.type])).toEqual([
      ["FunctionDeclaration", "Program"],
      ["ArrowFunctionExpression", "VariableDeclarator"],
    ]);
  });
});

describe("recorded exceptions", () => {
  afterEach(removeTempTrees);

  const bigFunction = `/** Branchy. */\nexport function branchy(value) { let count = 0;\n${decisionBody(11)}\nreturn count; }`;

  it("allows a function that is recorded with its measured value", async () => {
    const { failures } = await checkTree(
      { "src/a.js": bigFunction },
      { exceptions: { complexity: { "src/a.js:branchy": 12 } } },
    );

    expect(failures).toEqual([]);
  });

  it("reports a function that grew beyond its recorded value", async () => {
    const { failures } = await checkTree(
      { "src/a.js": bigFunction },
      { exceptions: { complexity: { "src/a.js:branchy": 11 } } },
    );

    expect(failures).toEqual(["src/a.js:2: branchy complexity 12 exceeds its recorded exception of 11"]);
  });

  it("reports an exception that is higher than the measured value", async () => {
    const { failures } = await checkTree(
      { "src/a.js": bigFunction },
      { exceptions: { complexity: { "src/a.js:branchy": 20 } } },
    );

    expect(failures).toEqual(['stale complexity exception "src/a.js:branchy": recorded 20 but measured 12; lower it']);
  });

  it("accepts a reason next to its exception and reports a reason without one", async () => {
    const recorded = { "src/a.js:branchy": 12 };
    const reasons = { "src/a.js:branchy": "The file is embedded as one function." };

    expect(
      (
        await checkTree(
          { "src/a.js": bigFunction },
          { exceptions: { complexity: recorded, reasons: { complexity: reasons } } },
        )
      ).failures,
    ).toEqual([]);
    expect(
      checkReasons({ complexity: {}, reasons: { complexity: reasons, length: { "src/b.js:big": "Reason." } } }),
    ).toEqual([
      'stale complexity reason "src/a.js:branchy": no exception is recorded for it; remove it',
      'stale length reason "src/b.js:big": no exception is recorded for it; remove it',
    ]);
  });

  it("reports exceptions for functions that are fixed or gone", async () => {
    const { failures } = await checkTree(
      { "src/a.js": "export {};" },
      { exceptions: { complexity: { "src/a.js:branchy": 12 }, length: { "src/gone.js:big": 70 } } },
    );

    expect(failures).toEqual([
      'stale complexity exception "src/a.js:branchy": the function is within 10 or no longer exists; remove it',
      'stale length exception "src/gone.js:big": the function is within 60 or no longer exists; remove it',
    ]);
  });

  it("keeps the largest measurement of functions that share a name", () => {
    const measured = [
      { path: "a.js", reportPath: "a.js", name: "f", line: 1, value: 12 },
      { path: "a.js", reportPath: "a.js", name: "f", line: 9, value: 14 },
      { path: "a.js", reportPath: "a.js", name: "f", line: 20, value: 13 },
    ];

    expect(checkLimit({ label: "complexity", unit: "", max: 10 }, measured, { "a.js:f": 14 })).toEqual([]);
  });

  it("reads the quality section of lint-exceptions.json next to the sources by default", async () => {
    const root = await createTempTree({ "src/a.js": bigFunction });
    const key = `${path.basename(root)}/src/a.js:branchy`;
    await writeFile(
      path.join(root, "lint-exceptions.json"),
      JSON.stringify({ quality: { complexity: { [key]: 12 } } }),
    );
    const options = { root, scanDirectories: ["src"], standaloneModules: [], resolutionOnlyModules: [] };

    expect((await runQualityChecks(options)).failures).toEqual([]);

    await writeFile(path.join(root, "lint-exceptions.json"), "{}");
    expect((await runQualityChecks(options)).failures).toEqual([
      expect.stringContaining("branchy complexity 12 exceeds 10"),
    ]);
  });

  it("runs without a lint-exceptions.json file and rejects one that is not valid JSON", async () => {
    const root = await createTempTree({ "src/a.js": "export {};" });
    const options = { root, scanDirectories: ["src"], standaloneModules: [], resolutionOnlyModules: [] };

    expect((await runQualityChecks(options)).failures).toEqual([]);

    await writeFile(path.join(root, "lint-exceptions.json"), "{");
    await expect(runQualityChecks(options)).rejects.toThrow(SyntaxError);
  });
});

describe("quality check report", () => {
  afterEach(removeTempTrees);
  afterEach(() => {
    process.exitCode = undefined;
    vi.restoreAllMocks();
  });

  /**
   * Runs the quality check's entry point over a temporary source tree and captures what it prints.
   * @param {Record<string, string>} files - Source tree to check.
   * @returns {Promise<{ stdout: string, stderr: string, exitCode: number | string | undefined }>} Captured output and exit code.
   */
  async function runMain(files) {
    const root = await createTempTree(files);
    const stdout = vi.spyOn(process.stdout, "write").mockReturnValue(true);
    const stderr = vi.spyOn(process.stderr, "write").mockReturnValue(true);
    await main({ root, scanDirectories: ["src"], standaloneModules: [], resolutionOnlyModules: [] });
    return {
      stdout: stdout.mock.calls.map(([chunk]) => chunk).join(""),
      stderr: stderr.mock.calls.map(([chunk]) => chunk).join(""),
      exitCode: process.exitCode,
    };
  }

  it("prints a summary and leaves the exit code alone when every check passes", async () => {
    const result = await runMain({ "src/a.js": "export {};", "src/b.js": "export {};" });

    expect(result).toEqual({
      stdout:
        "Frontend quality checks passed for 2 JavaScript files; complexity limit 10; function length limit 60 lines.\n",
      stderr: "",
      exitCode: undefined,
    });
  });

  it("prints each failure on its own line and fails the process", async () => {
    const result = await runMain({ "src/a.js": "export const one = 1;\nexport const two = 2;" });

    expect(result.stdout).toBe("");
    expect(result.stderr).toBe(
      'src/a.js: exported API "one" is missing JSDoc\nsrc/a.js: exported API "two" is missing JSDoc\n',
    );
    expect(result.exitCode).toBe(1);
  });
});
