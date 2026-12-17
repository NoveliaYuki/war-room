/** @fileoverview Reads and compares the semantic version in `VERSION` for the release checks. */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

/** Resolves the repository root from the release helper's location. */
export const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
/**
 * Reads and validates a strict three-part semantic version.
 * @param {string} value - The version text.
 * @param {string} source - Name of the input, used in the error message.
 * @returns {number[]} The major, minor, and patch numbers.
 */
export function parseVersion(value, source) {
  const match = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(value);
  if (!match)
    throw new Error(
      `${source} must contain a stable semantic version (for example 0.0.1); got ${JSON.stringify(value)}`,
    );
  return match.slice(1).map(Number);
}

/**
 * Read the release version from VERSION.
 * @param {string} [repoRoot] - Repository root that holds the VERSION file.
 * @returns {string} The trimmed version text.
 */
export function getReleaseVersion(repoRoot = root) {
  return readFileSync(resolve(repoRoot, "VERSION"), "utf8").trim();
}

/**
 * Verifies that the target version is exactly the requested semantic bump from the base version.
 * @param {string} baseVersion - The released version.
 * @param {string} targetVersion - The version in `VERSION`.
 * @param {string} bump - "patch", "minor", or "major".
 * @throws {Error} When a version is malformed, the bump is unknown, or the target is not the exact bump.
 */
export function validateBump(baseVersion, targetVersion, bump) {
  const base = parseVersion(baseVersion, "BASE_VERSION");
  parseVersion(targetVersion, "VERSION");
  if (!["patch", "minor", "major"].includes(bump)) {
    throw new Error(`VERSION_BUMP must be patch, minor, or major; got ${JSON.stringify(bump)}`);
  }

  const expected = [...base];
  if (bump === "major") {
    expected[0] += 1;
    expected[1] = 0;
    expected[2] = 0;
  } else if (bump === "minor") {
    expected[1] += 1;
    expected[2] = 0;
  } else {
    expected[2] += 1;
  }

  const expectedVersion = expected.join(".");
  if (targetVersion !== expectedVersion) {
    throw new Error(
      `VERSION ${targetVersion} is not the exact ${bump} bump from ${baseVersion}; expected ${expectedVersion}`,
    );
  }
}
