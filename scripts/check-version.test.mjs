/** @fileoverview Tests for the version check against temporary repositories. */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { checkVersion, runVersionCheck, verifySingleVersionSource } from "./check-version.mjs";

const script = join(import.meta.dirname, "check-version.mjs");

/**
 * Creates a repository layout with the files the version check reads.
 * @param {import('node:test').TestContext} t - The test context that removes the repository.
 * @param {{ version?: string, manifest?: object, backendDockerfile?: string, frontendDockerfile?: string }} [files] - File contents.
 * @returns {string} The repository root.
 */
function createRepository(t, files = {}) {
  const repoRoot = mkdtempSync(join(tmpdir(), "war-room-version-repo-"));
  t.after(() => rmSync(repoRoot, { recursive: true, force: true }));
  mkdirSync(join(repoRoot, "backend"));
  mkdirSync(join(repoRoot, "frontend"));
  writeFileSync(join(repoRoot, "VERSION"), `${files.version ?? "1.2.4"}\n`);
  writeFileSync(join(repoRoot, "package.json"), JSON.stringify(files.manifest ?? { name: "war-room" }));
  writeFileSync(join(repoRoot, "backend/Dockerfile"), files.backendDockerfile ?? "FROM golang:1.25\n");
  writeFileSync(
    join(repoRoot, "frontend/Dockerfile"),
    files.frontendDockerfile ?? 'FROM nginx\nLABEL org.opencontainers.image.title="War Room"\n',
  );
  return repoRoot;
}

/**
 * Runs the version check with captured output.
 * @param {string} repoRoot - The repository root to inspect.
 * @param {string} [baseVersion] - The version the release is bumped from.
 * @param {string} [bump] - The expected bump kind.
 * @returns {{ code: number, log: string[], error: string[] }} The exit code and the output.
 */
function run(repoRoot, baseVersion, bump) {
  const output = { log: [], error: [] };
  const code = runVersionCheck({
    repoRoot,
    baseVersion,
    bump,
    log: (message) => output.log.push(message),
    error: (message) => output.error.push(message),
  });
  return { code, ...output };
}

test("reports the sole version when no base version is given", (t) => {
  const result = run(createRepository(t));

  assert.deepEqual(result, { code: 0, log: ["VERSION 1.2.4 is the only app version."], error: [] });
});

test("treats an unspecified bump as a patch bump from the base version", (t) => {
  const result = run(createRepository(t), "1.2.3");

  assert.deepEqual(result.log, ["VERSION 1.2.4 is the only app version and the exact patch bump from 1.2.3."]);
  assert.equal(result.code, 0);
});

test("accepts the requested minor bump", (t) => {
  const repoRoot = createRepository(t, { version: "1.3.0" });

  assert.equal(
    checkVersion(repoRoot, "1.2.9", "minor"),
    "VERSION 1.3.0 is the only app version and the exact minor bump from 1.2.9.",
  );
});

test("fails when the version is not the exact requested bump", (t) => {
  const result = run(createRepository(t), "1.2.3", "minor");

  assert.equal(result.code, 1);
  assert.deepEqual(result.error, [
    "Version validation failed: VERSION 1.2.4 is not the exact minor bump from 1.2.3; expected 1.3.0",
  ]);
  assert.deepEqual(result.log, []);
});

test("fails when VERSION does not hold a stable semantic version", (t) => {
  const result = run(createRepository(t, { version: "1.2.4-beta" }));

  assert.equal(result.code, 1);
  assert.match(result.error[0], /VERSION must contain a stable semantic version/);
});

test("rejects a version field in package.json", (t) => {
  const repoRoot = createRepository(t, { manifest: { name: "war-room", version: "1.2.4" } });

  assert.throws(
    () => verifySingleVersionSource(repoRoot),
    /Remove package\.json version; VERSION is the sole application version source/,
  );
});

for (const [directory, option] of [
  ["backend", "backendDockerfile"],
  ["frontend", "frontendDockerfile"],
]) {
  test(`rejects a version label in the ${directory} Dockerfile`, (t) => {
    const repoRoot = createRepository(t, { [option]: 'FROM scratch\nLABEL version = "1.2.4"\n' });

    assert.throws(
      () => verifySingleVersionSource(repoRoot),
      new RegExp(`Remove the application version label from ${directory}/Dockerfile`),
    );
  });
}

test("ignores a build argument whose name merely ends in version", (t) => {
  const repoRoot = createRepository(t, { backendDockerfile: "ARG go_version=1.25\n" });

  assert.doesNotThrow(() => verifySingleVersionSource(repoRoot));
});

test("the command line validates this repository and prints the sole version", () => {
  const result = spawnSync(process.execPath, [script], {
    encoding: "utf8",
    env: { NODE_V8_COVERAGE: process.env.NODE_V8_COVERAGE },
  });

  assert.equal(result.status, 0);
  assert.match(result.stdout, /^VERSION \d+\.\d+\.\d+ is the only app version\.\n$/);
});

test("the command line exits with 1 when the base version is not an exact bump", () => {
  const result = spawnSync(process.execPath, [script], {
    encoding: "utf8",
    env: { BASE_VERSION: "99.0.0", VERSION_BUMP: "major", NODE_V8_COVERAGE: process.env.NODE_V8_COVERAGE },
  });

  assert.equal(result.status, 1);
  assert.match(
    result.stderr,
    /Version validation failed: VERSION \d+\.\d+\.\d+ is not the exact major bump from 99\.0\.0/,
  );
});
