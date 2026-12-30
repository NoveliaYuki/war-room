/** @fileoverview Tests for the Semgrep report check, which runs as a child process on sample reports. */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";

function checkReport(report, env = {}) {
  return spawnSync(process.execPath, ["scripts/check-semgrep-report.mjs"], {
    input: report,
    encoding: "utf8",
    env: { ...process.env, ...env },
  });
}

test("reports an empty Semgrep scan", () => {
  const result = checkReport(JSON.stringify({ results: [] }));

  assert.equal(result.status, 0);
  assert.match(result.stdout, /no security issues/);
});

test("fails with sanitized finding metadata only", () => {
  const secretValue = "synthetic-secret-value-never-print-this";
  const report = JSON.stringify({
    results: [
      {
        check_id: "go.test.security-rule",
        path: "backend/unsafe.go",
        start: { line: 23 },
        extra: { severity: "ERROR", lines: secretValue },
      },
    ],
  });
  const result = checkReport(report);
  const output = `${result.stdout}${result.stderr}`;

  assert.equal(result.status, 1);
  assert.match(output, /\[ERROR\] backend\/unsafe\.go:23 go\.test\.security-rule/);
  assert.equal(output.includes(secretValue), false);
});

test("fails closed on malformed or incomplete scanner output", () => {
  for (const report of ["{not-json", "{}"]) {
    const result = checkReport(report);

    assert.equal(result.status, 1);
    assert.match(result.stderr, /invalid JSON/);
  }
});

test("labels a finding that lacks every field with placeholders", () => {
  const result = checkReport(JSON.stringify({ results: [{}] }));

  assert.equal(result.status, 1);
  assert.equal(result.stderr, "[UNKNOWN] unknown path:0 unknown rule\n");
});

test("replaces control characters and truncates long labels to 160 characters", () => {
  const report = JSON.stringify({
    results: [
      {
        check_id: `rule\u001b[31m${"x".repeat(200)}`,
        path: "a\nb\u0085c",
        start: { line: 4 },
        extra: { severity: "WARNING" },
      },
    ],
  });
  const result = checkReport(report);
  const [label, location] = result.stderr.trim().split(" ");

  assert.equal(label, "[WARNING]");
  assert.equal(location, "a?b?c:4");
  assert.equal(result.stderr.trim().split(" ")[2], `rule?[31m${"x".repeat(160 - "rule?[31m".length)}`);
});

test("reports a line of zero when the start line is not a safe integer", () => {
  for (const line of [1.5, "7", null, 2 ** 60]) {
    const result = checkReport(JSON.stringify({ results: [{ check_id: "r", path: "p", start: { line } }] }));

    assert.equal(result.stderr, "[UNKNOWN] p:0 r\n");
  }
});

test("lists every finding on its own line", () => {
  const findings = [
    { check_id: "a", path: "one.go", start: { line: 1 } },
    { check_id: "b", path: "two.go", start: { line: 2 } },
  ];
  const result = checkReport(JSON.stringify({ results: findings }));

  assert.equal(result.stderr, "[UNKNOWN] one.go:1 a\n[UNKNOWN] two.go:2 b\n");
});

test("uses a configurable tool name from SAST_TOOL_NAME", () => {
  const emptyResult = checkReport(JSON.stringify({ results: [] }), { SAST_TOOL_NAME: "Opengrep" });
  assert.equal(emptyResult.status, 0);
  assert.equal(emptyResult.stdout, "Opengrep found no security issues.\n");

  const invalidResult = checkReport("{not-json", { SAST_TOOL_NAME: "Opengrep" });
  assert.equal(invalidResult.status, 1);
  assert.equal(invalidResult.stderr, "Opengrep returned invalid JSON.\n");
});
