/**
 * @fileoverview Unit tests for resolving local module imports that have no file extension.
 */

import { describe, expect, it } from "vitest";
import path from "node:path";
import { resolveLocalImport } from "../../scripts/moduleResolution.js";

describe("local module resolution without an extension", () => {
  const importer = path.resolve("/project/src/main.js");

  it("appends .js to an extensionless specifier", () => {
    const util = path.resolve("/project/src/util.js");

    expect(resolveLocalImport(importer, "./util", new Set([util]))).toBe(util);
  });

  it("falls back to the index file of a directory", () => {
    const index = path.resolve("/project/src/widgets/index.js");

    expect(resolveLocalImport(importer, "./widgets", new Set([index]))).toBe(index);
  });

  it("prefers the sibling file over the directory index", () => {
    const sibling = path.resolve("/project/src/widgets.js");
    const index = path.resolve("/project/src/widgets/index.js");

    expect(resolveLocalImport(importer, "./widgets", new Set([index, sibling]))).toBe(sibling);
  });

  it("resolves parent directory specifiers", () => {
    const shared = path.resolve("/project/shared/index.js");

    expect(resolveLocalImport(importer, "../shared", new Set([shared]))).toBe(shared);
  });

  it("ignores query and fragment suffixes on extensionless specifiers", () => {
    const util = path.resolve("/project/src/util.js");

    expect(resolveLocalImport(importer, "./util?v=2#top", new Set([util]))).toBe(util);
  });

  it("does not try an extension on a specifier that already has one", () => {
    const sources = new Set([path.resolve("/project/src/data.json.js")]);

    expect(resolveLocalImport(importer, "./data.json", sources)).toBeUndefined();
  });

  it("returns undefined when no source file matches", () => {
    expect(resolveLocalImport(importer, "./missing", new Set([path.resolve("/project/src/other.js")]))).toBeUndefined();
  });
});
