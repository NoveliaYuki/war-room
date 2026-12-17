/** @fileoverview Tests for the Trivy secret scan check, which runs as a child process on sample reports. */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";

function checkReport(report) {
  return spawnSync(process.execPath, ["scripts/check-trivy-secrets.mjs"], {
    input: report,
    encoding: "utf8",
  });
}

test("reports a clean secret scan", () => {
  const result = checkReport(JSON.stringify({ Results: [{ Secrets: [] }] }));

  assert.equal(result.status, 0);
  assert.match(result.stdout, /No secrets detected/);
});

test("fails with sanitized finding metadata", () => {
  const secretValue = "synthetic-secret-value-never-print-this";
  const report = JSON.stringify({
    Results: [
      {
        Target: "src/config.js",
        Secrets: [
          {
            RuleID: "test-rule",
            Severity: "HIGH",
            StartLine: 17,
            Match: secretValue,
          },
        ],
      },
    ],
  });
  const result = checkReport(report);
  const output = `${result.stdout}${result.stderr}`;

  assert.equal(result.status, 1);
  assert.match(output, /\[HIGH\] src\/config\.js:17 test-rule/);
  assert.equal(output.includes(secretValue), false);
});

test("fails closed on malformed scanner output", () => {
  const result = checkReport("{not-json");

  assert.equal(result.status, 1);
  assert.match(result.stderr, /invalid JSON/);
});

test("labels a secret that lacks every field with placeholders", () => {
  const result = checkReport(JSON.stringify({ Results: [{ Secrets: [{}] }] }));

  assert.equal(result.status, 1);
  assert.equal(result.stderr, "[UNKNOWN] unknown target:0 unknown rule\n");
});

test("reports a clean scan when the report has no results or no secrets list", () => {
  for (const report of [{}, { Results: [{ Target: "src" }] }]) {
    const result = checkReport(JSON.stringify(report));

    assert.equal(result.status, 0);
    assert.equal(result.stdout, "No secrets detected.\n");
  }
});

test("lists the secrets of every result on their own lines", () => {
  const report = {
    Results: [
      { Target: "a.env", Secrets: [{ RuleID: "r1", Severity: "HIGH", StartLine: 1 }] },
      { Target: "b.env", Secrets: [{ RuleID: "r2", Severity: "LOW", StartLine: 2 }] },
    ],
  };
  const result = checkReport(JSON.stringify(report));

  assert.equal(result.stderr, "[HIGH] a.env:1 r1\n[LOW] b.env:2 r2\n");
});
