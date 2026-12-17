/** @fileoverview Builds the static demo bundle: the shared frontend, the browser-only adapter, and the root headers. */

import { cp, mkdir, rm, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { runIfEntryPoint } from "./entryPoint.js";

const frontendRoot = resolve(import.meta.dirname, "..");

/**
 * Copies the frontend into a static demo bundle with root security headers and demo runtime config.
 * @param {string} [root] - Frontend directory that holds the sources.
 * @param {string} [output] - Directory that receives the bundle; replaced when it exists.
 * @returns {Promise<void>} Resolves once the bundle is written.
 */
export async function buildDemo(root = frontendRoot, output = resolve(root, "dist-demo")) {
  await rm(output, { recursive: true, force: true });
  await mkdir(output, { recursive: true });
  await cp(resolve(root, "index.html"), resolve(output, "index.html"));
  await cp(resolve(root, "privacy.html"), resolve(output, "privacy.html"));
  await cp(resolve(root, "public"), resolve(output, "public"), { recursive: true });
  await cp(resolve(root, "demo"), resolve(output, "demo"), { recursive: true });
  await rm(resolve(output, "demo/README.md"));
  await cp(resolve(root, "demo/_headers"), resolve(output, "_headers"));
  await rm(resolve(output, "demo/_headers"));
  await writeFile(resolve(output, "runtime-config.json"), `${JSON.stringify({ mode: "demo" }, null, 2)}\n`);
}

await runIfEntryPoint(import.meta.url, buildDemo);
