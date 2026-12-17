/**
 * @fileoverview Checks that `VERSION` is the only place that declares the application version. When `BASE_VERSION` is
 * set, it also checks that `VERSION` is the exact `VERSION_BUMP` (patch by default) from that version.
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { runIfEntryPoint } from "./main-module.mjs";
import { getReleaseVersion, parseVersion, root, validateBump } from "./version-utils.mjs";

/**
 * Verifies that VERSION is the only place that declares the application version.
 * @param {string} repoRoot - The repository root to inspect.
 */
export function verifySingleVersionSource(repoRoot) {
  const manifest = JSON.parse(readFileSync(resolve(repoRoot, "package.json"), "utf8"));
  if ("version" in manifest) {
    throw new Error("Remove package.json version; VERSION is the sole application version source");
  }

  for (const dockerfile of ["backend/Dockerfile", "frontend/Dockerfile"]) {
    const content = readFileSync(resolve(repoRoot, dockerfile), "utf8");
    if (/\bversion\s*=/i.test(content)) {
      throw new Error(`Remove the application version label from ${dockerfile}; VERSION is the sole version source`);
    }
  }
}

/**
 * Validates the release version and, when a base version is given, the bump.
 * @param {string} repoRoot - The repository root to inspect.
 * @param {string | undefined} baseVersion - The version the release is bumped from, when known.
 * @param {string | undefined} requestedBump - The expected bump kind; defaults to patch.
 * @returns {string} The success message.
 */
export function checkVersion(repoRoot, baseVersion, requestedBump) {
  const version = getReleaseVersion(repoRoot);
  parseVersion(version, "VERSION");
  verifySingleVersionSource(repoRoot);
  if (!baseVersion) return `VERSION ${version} is the only app version.`;

  const bump = requestedBump || "patch";
  validateBump(baseVersion, version, bump);
  return `VERSION ${version} is the only app version and the exact ${bump} bump from ${baseVersion}.`;
}

/**
 * Runs the version check and reports the result.
 * @param {{ repoRoot?: string, baseVersion?: string, bump?: string, log?: (message: string) => void, error?: (message: string) => void }} [deps] - Overridable inputs and outputs.
 * @returns {number} The process exit code.
 */
export function runVersionCheck({
  repoRoot = root,
  baseVersion = process.env.BASE_VERSION,
  bump = process.env.VERSION_BUMP,
  log = console.log,
  error = console.error,
} = {}) {
  try {
    log(checkVersion(repoRoot, baseVersion, bump));
    return 0;
  } catch (failure) {
    error(`Version validation failed: ${failure.message}`);
    return 1;
  }
}

await runIfEntryPoint(import.meta.url, runVersionCheck);
