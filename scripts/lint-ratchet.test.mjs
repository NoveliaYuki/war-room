/** @fileoverview Tests for comparing lint findings with recorded exceptions. */
import assert from "node:assert/strict";
import test from "node:test";
import { checkExceptions, tightenExceptions } from "./lint-ratchet.mjs";

/**
 * Builds a finding in a file.
 * @param {string} file - File path.
 * @param {string} rule - Rule identifier.
 * @param {number} [line] - Line of the finding.
 * @returns {import("./lint-ratchet.mjs").Finding} The finding.
 */
function finding(file, rule, line = 1) {
  return { rule, file, line, message: "problem" };
}

const everyFileExists = () => true;

test("accepts findings that match the recorded exceptions exactly", () => {
  const findings = [finding("a.js", "no-unused-vars"), finding("a.js", "no-unused-vars", 2), finding("b.js", "eqeqeq")];
  const recorded = { "no-unused-vars": { "a.js": 2 }, eqeqeq: { "b.js": 1 } };

  assert.deepEqual(checkExceptions(findings, recorded, everyFileExists), []);
});

test("reports a finding in a file without an exception", () => {
  const failures = checkExceptions([finding("a.js", "eqeqeq", 7)], {}, everyFileExists);

  assert.deepEqual(failures, ["a.js:7: eqeqeq problem"]);
});

test("reports every finding of a rule in a file that has more than its recorded exceptions", () => {
  const findings = [finding("a.js", "eqeqeq", 1), finding("a.js", "eqeqeq", 2)];

  const failures = checkExceptions(findings, { eqeqeq: { "a.js": 1 } }, everyFileExists);

  assert.deepEqual(failures, [
    "a.js: eqeqeq has 2 findings, 1 recorded as exceptions",
    "a.js:1: eqeqeq problem",
    "a.js:2: eqeqeq problem",
  ]);
});

test("reports a recorded exception for a file that no longer exists", () => {
  const failures = checkExceptions([], { eqeqeq: { "gone.js": 1 } }, () => false);

  assert.deepEqual(failures, ["stale exception: gone.js does not exist (eqeqeq); remove it"]);
});

test("reports a recorded exception without findings left", () => {
  const failures = checkExceptions([], { eqeqeq: { "a.js": 2 } }, everyFileExists);

  assert.deepEqual(failures, ["stale exception: a.js has no eqeqeq findings left; remove it"]);
});

test("reports a recorded count that is higher than the findings left", () => {
  const failures = checkExceptions([finding("a.js", "eqeqeq")], { eqeqeq: { "a.js": 3 } }, everyFileExists);

  assert.deepEqual(failures, ["stale exception: a.js eqeqeq records 3 but 1 remain; lower it"]);
});

test("lowers counts, drops fixed exceptions and sorts the result", () => {
  const findings = [finding("b.js", "eqeqeq"), finding("a.js", "no-var"), finding("a.js", "no-var", 2)];
  const recorded = { "no-var": { "b.js": 1, "a.js": 5 }, eqeqeq: { "b.js": 1, "c.js": 2 }, "no-eval": { "a.js": 1 } };

  const { exceptions, refused } = tightenExceptions(findings, recorded);

  assert.deepEqual(refused, []);
  assert.deepEqual(exceptions, { eqeqeq: { "b.js": 1 }, "no-var": { "a.js": 2 } });
  assert.deepEqual(Object.keys(exceptions), ["eqeqeq", "no-var"]);
});

test("refuses to record findings that are not covered", () => {
  const findings = [finding("a.js", "eqeqeq", 4), finding("a.js", "eqeqeq", 5), finding("new.js", "no-var", 9)];

  const { exceptions, refused } = tightenExceptions(findings, { eqeqeq: { "a.js": 1 } });

  assert.deepEqual(refused, ["a.js:4: eqeqeq problem", "a.js:5: eqeqeq problem", "new.js:9: no-var problem"]);
  assert.deepEqual(exceptions, { eqeqeq: { "a.js": 1 } });
});
