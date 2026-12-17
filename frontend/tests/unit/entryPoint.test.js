/**
 * @fileoverview Unit tests for the guard that runs a script only when it is the entry point.
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { symlink } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { runIfEntryPoint } from "../../scripts/entryPoint.js";
import { createTempTree, removeTempTrees } from "./tempTree.js";

describe("script entry point guard", () => {
  afterEach(removeTempTrees);

  it("runs the main function and returns its result when the module is the entry script", async () => {
    const root = await createTempTree({ "tool.mjs": "" });
    const entry = path.join(root, "tool.mjs");
    const main = vi.fn(() => "done");

    expect(runIfEntryPoint(pathToFileURL(entry).href, main, entry)).toBe("done");
    expect(main).toHaveBeenCalledOnce();
  });

  it("does nothing when another script is the entry point", async () => {
    const root = await createTempTree({ "tool.mjs": "", "other.mjs": "" });
    const main = vi.fn();

    expect(
      runIfEntryPoint(pathToFileURL(path.join(root, "tool.mjs")).href, main, path.join(root, "other.mjs")),
    ).toBeUndefined();
    expect(main).not.toHaveBeenCalled();
  });

  it("does nothing when there is no entry script", () => {
    const main = vi.fn();

    expect(runIfEntryPoint("file:///tool.mjs", main, undefined)).toBeUndefined();
    expect(runIfEntryPoint("file:///tool.mjs", main, "")).toBeUndefined();
    expect(main).not.toHaveBeenCalled();
  });

  it("recognises the module when the entry script is reached through a symbolic link", async () => {
    const root = await createTempTree({ "real/tool.mjs": "" });
    await symlink(path.join(root, "real"), path.join(root, "link"));
    const main = vi.fn(() => 1);

    expect(
      runIfEntryPoint(pathToFileURL(path.join(root, "real/tool.mjs")).href, main, path.join(root, "link/tool.mjs")),
    ).toBe(1);
  });

  it("compares by path when the entry script does not exist on disk", () => {
    const main = vi.fn(() => "ran");
    const missing = path.resolve("does-not-exist/tool.mjs");

    expect(runIfEntryPoint(pathToFileURL(missing).href, main, missing)).toBe("ran");
  });
});
