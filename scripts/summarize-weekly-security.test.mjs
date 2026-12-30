/** @fileoverview Tests for the weekly Trivy and ZAP security report summarizer. */

import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { buildWeeklySummary, summarizeWeeklySecurity } from "./summarize-weekly-security.mjs";

function makeTempDir(t) {
  const dir = mkdtempSync(join(tmpdir(), "war-room-weekly-sec-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function writeJson(dir, name, data) {
  const path = join(dir, name);
  writeFileSync(path, JSON.stringify(data), "utf8");
  return path;
}

test("summarizes Trivy vulnerabilities, misconfigurations, and ZAP alerts deterministically", (t) => {
  const dir = makeTempDir(t);
  const trivyPath = writeJson(dir, "backend.json", {
    Results: [
      {
        Target: "backend",
        Vulnerabilities: [
          { VulnerabilityID: "CVE-2026-1000", PkgName: "openssl", Severity: "HIGH" },
          { VulnerabilityID: "CVE-2026-2000", PkgName: "zlib", Severity: "medium" },
          { VulnerabilityID: "CVE-2026-3000", PkgName: "foo", Severity: "WEIRD" },
        ],
        Misconfigurations: [{ ID: "DS002", Severity: "CRITICAL" }],
      },
    ],
  });
  const zapPath = writeJson(dir, "zap-report.json", {
    site: [
      {
        alerts: [
          { riskcode: "3", pluginid: "40012", name: "Cross Site Scripting" },
          { riskcode: "2", pluginid: "10038", name: "CSP Not Set" },
          { riskcode: "1", pluginid: "10054", alert: "Cookie without SameSite" },
          { riskcode: "0", pluginid: "10109", name: "Modern Web Application" },
        ],
      },
    ],
  });

  const first = buildWeeklySummary({ trivy: [trivyPath], zap: zapPath });
  const second = buildWeeklySummary({ trivy: [trivyPath], zap: zapPath });

  assert.equal(first.hasFindings, true);
  assert.equal(first.totalFindings, 7);
  assert.equal(first.fingerprint, second.fingerprint);
  assert.match(first.markdown, /\| backend \| 1 \| 1 \| 1 \| 0 \| 1 \|/);
  assert.match(first.markdown, /\| 1 \| 1 \| 1 \| 1 \|/);
  assert.match(first.markdown, /trivy:HIGH:CVE-2026-1000:openssl/);
  assert.match(first.markdown, /trivy-config:CRITICAL:DS002:backend/);
  assert.match(first.markdown, /zap:Medium:10038:CSP Not Set/);
  assert.doesNotMatch(first.markdown, /10109/);
});

test("reports no findings when reports are empty or only contain informational ZAP alerts", (t) => {
  const dir = makeTempDir(t);
  const trivyPath = writeJson(dir, "source.json", { Results: [{}] });
  const zapPath = writeJson(dir, "zap-report.json", {
    site: [{ alerts: [{ riskcode: "0", pluginid: "10049", name: "Non-Storable Content" }] }],
  });

  const result = buildWeeklySummary({ trivy: [trivyPath], zap: zapPath });

  assert.equal(result.hasFindings, false);
  assert.equal(result.totalFindings, 0);
  assert.match(result.markdown, /No actionable findings detected/);
});

test("sanitizes control characters and caps listed findings at 40 items", (t) => {
  const dir = makeTempDir(t);
  const vulns = Array.from({ length: 45 }, (_, index) => ({
    VulnerabilityID: `CVE-2026-${String(index).padStart(4, "0")}`,
    PkgName: index === 0 ? "pkg\nwith|pipe`tick" : `pkg-${index}`,
    Severity: "LOW",
  }));
  const trivyPath = writeJson(dir, "frontend.json", { Results: [{ Target: "frontend", Vulnerabilities: vulns }] });

  const result = buildWeeklySummary({ trivy: [trivyPath] });

  assert.equal(result.totalFindings, 45);
  assert.match(result.markdown, /pkg with pipe tick/);
  assert.match(result.markdown, /\.\.\.and 5 more/);
});

test("writes markdown and metadata files through the CLI and handles defaults", (t) => {
  const dir = makeTempDir(t);
  const trivyPath = writeJson(dir, "config.json", {});
  const outPath = join(dir, "summary.md");
  const metaPath = join(dir, "meta.json");
  const logged = [];

  const code = summarizeWeeklySecurity(["--trivy", trivyPath, "--out", outPath, "--meta", metaPath], {
    log: (msg) => logged.push(msg),
  });

  assert.equal(code, 0);
  assert.deepEqual(logged, []);
  assert.match(readFileSync(outPath, "utf8"), /Weekly security scan summary/);
  assert.equal(JSON.parse(readFileSync(metaPath, "utf8")).hasFindings, false);
});

test("prints markdown to stdout when --out is omitted and reports missing args or invalid flags", (t) => {
  const dir = makeTempDir(t);
  const zapPath = writeJson(dir, "zap.json", { site: [{ alerts: [{}] }] });
  const logged = [];
  const errors = [];

  assert.equal(summarizeWeeklySecurity(["--zap", zapPath], { log: (msg) => logged.push(msg) }), 0);
  assert.match(logged[0], /OWASP ZAP baseline/);

  assert.equal(summarizeWeeklySecurity([], { error: (msg) => errors.push(msg) }), 2);
  assert.equal(summarizeWeeklySecurity(["--unknown", "x"], { error: (msg) => errors.push(msg) }), 1);
  assert.equal(summarizeWeeklySecurity(["--trivy"], { error: (msg) => errors.push(msg) }), 1);
  assert.match(errors[0], /Usage:/);
  assert.match(errors[1], /Unknown option/);
  assert.match(errors[2], /Missing value/);
});

test("fills fallbacks when Trivy finding fields are omitted", (t) => {
  const dir = makeTempDir(t);
  const trivyPath = writeJson(dir, "fallback.json", {
    Results: [{ Vulnerabilities: [{}], Misconfigurations: [{}] }],
  });

  const result = buildWeeklySummary({ trivy: [trivyPath] });

  assert.match(result.markdown, /trivy:UNKNOWN:UNKNOWN-VULN:unknown-pkg/);
  assert.match(result.markdown, /trivy-config:UNKNOWN:UNKNOWN-CONFIG:unknown-target/);
});
