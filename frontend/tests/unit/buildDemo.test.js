/**
 * @fileoverview Unit tests for the static demo build: the files it copies, the bundle it writes, and the checks it runs.
 */

import { afterEach, describe, expect, it } from "vitest";
import { access, readFile } from "node:fs/promises";
import path from "node:path";
import { buildDemo } from "../../scripts/build-demo.mjs";
import { checkDemoBuild } from "../../scripts/check-demo-build.mjs";
import { createTempTree, removeTempTrees } from "./tempTree.js";

const headersFile = [
  "/*",
  "  X-Content-Type-Options: nosniff",
  "  X-Frame-Options: DENY",
  "  Referrer-Policy: no-referrer",
  "  Cross-Origin-Opener-Policy: same-origin",
  "  Content-Security-Policy: default-src 'self'",
  "  Permissions-Policy: camera=()",
  "",
].join("\n");

/**
 * Lists the smallest frontend source tree the demo build accepts.
 * @returns {Record<string, string>} File contents keyed by path relative to the frontend directory.
 */
function frontendSources() {
  return {
    "index.html": "<title>index</title>",
    "privacy.html": "<title>privacy</title>",
    "public/js/boot.js": "export {};",
    "public/css/app.css": "body {}",
    "demo/demoStore.js": "export {};",
    "demo/data/jobs.js": "export {};",
    "demo/README.md": "# demo notes",
    "demo/_headers": headersFile,
  };
}

/**
 * Checks whether a path exists on disk.
 * @param {string} filePath - Path to test.
 * @returns {Promise<boolean>} Whether the path exists.
 */
async function exists(filePath) {
  return access(filePath).then(
    () => true,
    () => false,
  );
}

describe("static demo build", () => {
  afterEach(removeTempTrees);

  it("copies the pages, public assets and demo adapter into dist-demo", async () => {
    const root = await createTempTree(frontendSources());

    await buildDemo(root);

    const output = path.join(root, "dist-demo");
    expect(await readFile(path.join(output, "index.html"), "utf8")).toBe("<title>index</title>");
    expect(await readFile(path.join(output, "privacy.html"), "utf8")).toBe("<title>privacy</title>");
    expect(await readFile(path.join(output, "public/css/app.css"), "utf8")).toBe("body {}");
    expect(await readFile(path.join(output, "public/js/boot.js"), "utf8")).toBe("export {};");
    expect(await readFile(path.join(output, "demo/data/jobs.js"), "utf8")).toBe("export {};");
  });

  it("moves the deployment headers to the output root and drops the demo notes", async () => {
    const root = await createTempTree(frontendSources());

    await buildDemo(root);

    const output = path.join(root, "dist-demo");
    expect(await readFile(path.join(output, "_headers"), "utf8")).toBe(headersFile);
    expect(await exists(path.join(output, "demo/_headers"))).toBe(false);
    expect(await exists(path.join(output, "demo/README.md"))).toBe(false);
  });

  it("selects demo mode in the runtime config", async () => {
    const root = await createTempTree(frontendSources());

    await buildDemo(root);

    const config = await readFile(path.join(root, "dist-demo/runtime-config.json"), "utf8");
    expect(config).toBe('{\n  "mode": "demo"\n}\n');
  });

  it("replaces a previous build instead of merging into it", async () => {
    const root = await createTempTree({ ...frontendSources(), "dist-demo/stale.html": "old" });

    await buildDemo(root);

    expect(await exists(path.join(root, "dist-demo/stale.html"))).toBe(false);
    expect(await exists(path.join(root, "dist-demo/index.html"))).toBe(true);
  });

  it("writes to a custom output directory", async () => {
    const root = await createTempTree(frontendSources());
    const output = path.join(root, "elsewhere");

    await buildDemo(root, output);

    expect(await exists(path.join(output, "index.html"))).toBe(true);
    expect(await exists(path.join(root, "dist-demo"))).toBe(false);
  });

  it("fails when a source file is missing", async () => {
    const sources = frontendSources();
    delete sources["privacy.html"];
    const root = await createTempTree(sources);

    await expect(buildDemo(root)).rejects.toThrow(/privacy\.html/);
  });

  it("produces a bundle that passes the demo build check", async () => {
    const root = await createTempTree(frontendSources());
    await buildDemo(root);
    const messages = [];

    await checkDemoBuild(path.join(root, "dist-demo"), (message) => messages.push(message));

    expect(messages).toEqual(["Static demo build includes its entry point, demo adapter, and root security headers."]);
  });
});
