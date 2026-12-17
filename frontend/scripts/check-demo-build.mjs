/** @fileoverview Checks that a built static demo bundle has its entry files, demo runtime mode, and root security headers. */

import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runIfEntryPoint } from "./entryPoint.js";

const frontendRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const requiredFiles = ["index.html", "runtime-config.json", "_headers", "public/js/boot.js", "demo/demoStore.js"];
const requiredHeaders = [
  "X-Content-Type-Options",
  "X-Frame-Options",
  "Referrer-Policy",
  "Cross-Origin-Opener-Policy",
  "Content-Security-Policy",
  "Permissions-Policy",
];

async function isFile(filePath) {
  const metadata = await stat(filePath).catch(() => null);
  return Boolean(metadata?.isFile());
}

/**
 * Verifies that a static demo bundle has its entry files, demo runtime mode and root security headers.
 * @param {string} [output] - Directory that holds the built demo bundle.
 * @param {(message: string) => void} [log] - Receives the success message.
 * @returns {Promise<void>} Resolves when the bundle is valid, rejects with the first problem found.
 */
export async function checkDemoBuild(output = path.join(frontendRoot, "dist-demo"), log = console.log) {
  for (const filename of requiredFiles) {
    if (!(await isFile(path.join(output, filename)))) throw new Error(`Static demo build is missing ${filename}`);
  }

  const runtimeConfig = JSON.parse(await readFile(path.join(output, "runtime-config.json"), "utf8"));
  if (runtimeConfig.mode !== "demo") throw new Error("Static demo build does not select demo mode");

  const headers = await readFile(path.join(output, "_headers"), "utf8");
  for (const name of requiredHeaders) {
    if (!new RegExp(`^\\s+${name}:`, "m").test(headers)) {
      throw new Error(`Static demo deployment headers are missing ${name}`);
    }
  }

  if (
    await stat(path.join(output, "demo/_headers")).then(
      () => true,
      () => false,
    )
  ) {
    throw new Error("Static demo deployment headers must be at the output root");
  }

  log("Static demo build includes its entry point, demo adapter, and root security headers.");
}

await runIfEntryPoint(import.meta.url, checkDemoBuild);
