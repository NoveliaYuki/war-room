/** @fileoverview Tests for reading and auditing the Go lint baseline. */
import assert from "node:assert/strict";
import test from "node:test";
import { findStaleEntries, parseBaseline } from "./go-baseline.mjs";

const config = `linters:
  exclusions:
    generated: lax
    # baseline-begin
    # Findings that predate a rule.
    rules:
      - path: pkg/handlers/handlers\\.go
        linters: [funlen]
        text: RegisterRoutes
      - path: cmd/server/api_token\\.go
        linters: [revive]
        text: package-comments
        # baseline-end

formatters:
  enable: [gofmt]
`;

test("reads the baseline entries and removes the block from the configuration", () => {
  const { entries, withoutBaseline } = parseBaseline(config);

  assert.deepEqual(entries, [
    { path: "pkg/handlers/handlers\\.go", linter: "funlen", text: "RegisterRoutes" },
    { path: "cmd/server/api_token\\.go", linter: "revive", text: "package-comments" },
  ]);
  assert.equal(withoutBaseline, "linters:\n  exclusions:\n    generated: lax\n\nformatters:\n  enable: [gofmt]\n");
});

test("returns the configuration unchanged when it has no baseline block", () => {
  assert.deepEqual(parseBaseline("version: 2\n"), { entries: [], withoutBaseline: "version: 2\n" });
});

test("rejects an entry that is not written as path, linters and text", () => {
  const broken = config.replace("        linters: [funlen]\n", "");

  assert.throws(() => parseBaseline(broken), /not written as path, linters, text/);
});

test("lists the entries that match no finding", () => {
  const { entries } = parseBaseline(config);
  const issues = [
    {
      FromLinter: "funlen",
      Text: "Function 'RegisterRoutes' is too long (80 > 60)",
      Pos: { Filename: "/repo/backend/pkg/handlers/handlers.go" },
    },
    {
      FromLinter: "revive",
      Text: "package-comments: should have a package comment",
      Pos: { Filename: "/repo/backend/pkg/other.go" },
    },
  ];

  assert.deepEqual(findStaleEntries(entries, issues), [
    "stale baseline exception in backend/.golangci.yml: revive cmd/server/api_token\\.go package-comments",
  ]);
});

test("treats an entry as stale when only its linter differs", () => {
  const { entries } = parseBaseline(config);
  const issues = [{ FromLinter: "godot", Text: "RegisterRoutes", Pos: { Filename: "pkg/handlers/handlers.go" } }];

  assert.equal(findStaleEntries([entries[0]], issues).length, 1);
});
