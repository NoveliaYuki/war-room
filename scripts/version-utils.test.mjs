/** @fileoverview Tests for the version parsing and bump checks. */

import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { getReleaseVersion, parseVersion, root, validateBump } from "./version-utils.mjs";

test("parses a stable version into numeric parts", () => {
  assert.deepEqual(parseVersion("10.0.7", "VERSION"), [10, 0, 7]);
});

for (const invalid of ["1.2", "01.2.3", "1.2.3-rc1", "v1.2.3", ""]) {
  test(`rejects the version ${JSON.stringify(invalid)} and names its source`, () => {
    assert.throws(
      () => parseVersion(invalid, "BASE_VERSION"),
      new RegExp(
        `BASE_VERSION must contain a stable semantic version.*got ${JSON.stringify(invalid).replace(/\\/g, "\\\\")}`,
      ),
    );
  });
}

test("reads and trims the version from the VERSION file of a repository", (t) => {
  const directory = mkdtempSync(join(tmpdir(), "war-room-version-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  writeFileSync(join(directory, "VERSION"), "3.4.5\n\n");

  assert.equal(getReleaseVersion(directory), "3.4.5");
});

test("reads the version of this repository by default", () => {
  assert.match(getReleaseVersion(), /^\d+\.\d+\.\d+$/);
  assert.equal(root, join(import.meta.dirname, ".."));
});

for (const [bump, base, target] of [
  ["patch", "1.2.3", "1.2.4"],
  ["minor", "1.2.3", "1.3.0"],
  ["major", "1.2.3", "2.0.0"],
]) {
  test(`accepts the exact ${bump} bump from ${base} to ${target}`, () => {
    assert.doesNotThrow(() => validateBump(base, target, bump));
  });
}

test("rejects a target that is not the exact bump and states the expected version", () => {
  assert.throws(
    () => validateBump("1.2.3", "1.4.0", "minor"),
    /VERSION 1\.4\.0 is not the exact minor bump from 1\.2\.3; expected 1\.3\.0/,
  );
});

test("rejects a patch bump that skips a number", () => {
  assert.throws(() => validateBump("1.2.3", "1.2.5", "patch"), /expected 1\.2\.4/);
});

test("rejects an unknown bump kind", () => {
  assert.throws(
    () => validateBump("1.2.3", "1.2.4", "huge"),
    /VERSION_BUMP must be patch, minor, or major; got "huge"/,
  );
});

test("rejects an invalid base or target version before comparing", () => {
  assert.throws(() => validateBump("1.2", "1.2.4", "patch"), /BASE_VERSION must contain/);
  assert.throws(() => validateBump("1.2.3", "next", "patch"), /VERSION must contain/);
});
