/**
 * @fileoverview Unit tests for the static demo build check: required files, deployment headers, and the failures it reports.
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { checkDemoBuild } from "../../scripts/check-demo-build.mjs";
import { createTempTree, removeTempTrees } from "./tempTree.js";

const headerNames = [
  "X-Content-Type-Options",
  "X-Frame-Options",
  "Referrer-Policy",
  "Cross-Origin-Opener-Policy",
  "Content-Security-Policy",
  "Permissions-Policy",
];
const requiredFiles = ["index.html", "runtime-config.json", "_headers", "public/js/boot.js", "demo/demoStore.js"];

/**
 * Builds a deployment headers file with one entry per name.
 * @param {string[]} [names] - Header names to include.
 * @returns {string} A deployment headers file protecting every path.
 */
function headersWith(names = headerNames) {
  return ["/*", ...names.map((name) => `  ${name}: value`), ""].join("\n");
}

/**
 * Builds the files of a demo bundle that passes every check.
 * @param {Record<string, string | undefined>} [overrides] - Files to replace, or remove when undefined.
 * @returns {Record<string, string>} A valid demo bundle.
 */
function validBundle(overrides = {}) {
  /** @type {Record<string, string | undefined>} */
  const files = {
    "index.html": "<html></html>",
    "runtime-config.json": '{"mode":"demo"}',
    _headers: headersWith(),
    "public/js/boot.js": "export {};",
    "demo/demoStore.js": "export {};",
    ...overrides,
  };
  return Object.fromEntries(Object.entries(files).filter(([, content]) => content !== undefined));
}

describe("static demo build check", () => {
  afterEach(removeTempTrees);

  it("accepts a complete bundle and reports success", async () => {
    const output = await createTempTree(validBundle());
    const log = vi.fn();

    await checkDemoBuild(output, log);

    expect(log).toHaveBeenCalledWith(
      "Static demo build includes its entry point, demo adapter, and root security headers.",
    );
  });

  it.each(requiredFiles)("rejects a bundle without %s", async (missing) => {
    const output = await createTempTree(validBundle({ [missing]: undefined }));
    const log = vi.fn();

    await expect(checkDemoBuild(output, log)).rejects.toThrow(`Static demo build is missing ${missing}`);
    expect(log).not.toHaveBeenCalled();
  });

  it("rejects a required file that is a directory", async () => {
    const output = await createTempTree(validBundle({ "index.html": undefined, "index.html/inner.txt": "x" }));

    await expect(checkDemoBuild(output, vi.fn())).rejects.toThrow("Static demo build is missing index.html");
  });

  it("rejects a runtime config that does not select demo mode", async () => {
    const output = await createTempTree(validBundle({ "runtime-config.json": '{"mode":"live"}' }));

    await expect(checkDemoBuild(output, vi.fn())).rejects.toThrow("Static demo build does not select demo mode");
  });

  it("rejects a runtime config that is not JSON", async () => {
    const output = await createTempTree(validBundle({ "runtime-config.json": "mode=demo" }));

    await expect(checkDemoBuild(output, vi.fn())).rejects.toThrow(SyntaxError);
  });

  it.each(headerNames)("rejects deployment headers without %s", async (name) => {
    const output = await createTempTree(
      validBundle({ _headers: headersWith(headerNames.filter((header) => header !== name)) }),
    );

    await expect(checkDemoBuild(output, vi.fn())).rejects.toThrow(`Static demo deployment headers are missing ${name}`);
  });

  it("does not accept a header name that is only mentioned in a value", async () => {
    const content =
      headersWith(headerNames.filter((header) => header !== "Referrer-Policy")) + "  X-Note: Referrer-Policy: none\n";
    const output = await createTempTree(validBundle({ _headers: content }));

    await expect(checkDemoBuild(output, vi.fn())).rejects.toThrow("missing Referrer-Policy");
  });

  it("rejects headers left inside the demo directory", async () => {
    const output = await createTempTree(validBundle({ "demo/_headers": headersWith() }));

    await expect(checkDemoBuild(output, vi.fn())).rejects.toThrow(
      "Static demo deployment headers must be at the output root",
    );
  });
});
