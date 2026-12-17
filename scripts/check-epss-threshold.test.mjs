/** @fileoverview Tests for the EPSS threshold check, which runs against a fake network. */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { checkEpssThreshold } from "./check-epss-threshold.mjs";

const script = join(import.meta.dirname, "check-epss-threshold.mjs");
const EPSS_URL = "https://api.first.org/data/v1/epss";
const KEV_URL = "https://www.cisa.gov/sites/default/files/feeds/known_exploited_vulnerabilities.json";

/**
 * Writes Trivy reports to a temporary directory.
 * @param {import('node:test').TestContext} t - The test context that removes the files.
 * @param {object[] | string[]} reports - Report objects, or raw text for malformed reports.
 * @returns {string[]} The report paths.
 */
function writeReports(t, reports) {
  const directory = mkdtempSync(join(tmpdir(), "war-room-epss-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return reports.map((report, index) => {
    const path = join(directory, `report-${index}.json`);
    writeFileSync(path, typeof report === "string" ? report : JSON.stringify(report));
    return path;
  });
}

/**
 * Builds a Trivy report with one result that holds the given vulnerabilities.
 * @param {object[]} vulnerabilities - The Trivy vulnerability records.
 * @param {string} [target] - The scanned target.
 * @returns {{ Results: object[] }} The report.
 */
function trivyReport(vulnerabilities, target = "app:latest") {
  return { Results: [{ Target: target, Vulnerabilities: vulnerabilities }] };
}

/**
 * Builds a minimal Trivy vulnerability record.
 * @param {string} id - The vulnerability identifier.
 * @param {object} [extra] - Fields that replace the defaults.
 * @returns {Record<string, any>} The record.
 */
function vulnerability(id, extra = {}) {
  return { VulnerabilityID: id, PkgName: "openssl", InstalledVersion: "3.0.1", Severity: "HIGH", ...extra };
}

/**
 * Builds a JSON response for a fake fetch.
 * @param {any} payload - The body to return from `json()`.
 * @param {number} [status] - The HTTP status.
 * @returns {{ ok: boolean, status: number, json: () => Promise<any> }} The response.
 */
function jsonResponse(payload, status = 200) {
  return { ok: status < 400, status, json: async () => payload };
}

/**
 * Runs the check against a fake network.
 * @param {string[]} paths - Report paths.
 * @param {{ epss?: Record<string, number | string>, kev?: string[], handler?: (url: string, attempt: number) => any }} [network] - Fake service data.
 * @returns {Promise<{ code: number, requests: string[], sleeps: number[], log: string[], error: string[] }>} The exit code, the requests made, the waits, and the output.
 */
async function run(paths, { epss = {}, kev = [], handler } = {}) {
  const requests = [];
  const sleeps = [];
  const output = { log: [], error: [] };
  const attempts = new Map();
  const fetch = async (url) => {
    requests.push(url);
    const attempt = (attempts.get(url) ?? 0) + 1;
    attempts.set(url, attempt);
    if (handler) return handler(url, attempt);
    if (url === KEV_URL) return jsonResponse({ vulnerabilities: kev.map((cveID) => ({ cveID })) });
    const requested = new URL(url).searchParams.get("cve").split(",");
    const data = requested
      .filter((cve) => cve in epss)
      .map((cve) => ({ cve, epss: String(epss[cve]), date: "2026-01-01" }));
    return jsonResponse({ data });
  };
  const code = await checkEpssThreshold(paths, {
    fetch,
    sleep: async (milliseconds) => {
      sleeps.push(milliseconds);
    },
    log: (message) => output.log.push(message),
    error: (message) => output.error.push(message),
  });
  return { code, requests, sleeps, ...output };
}

test("prints a usage line and exits with 2 when no report is given", async () => {
  const result = await run([]);

  assert.equal(result.code, 2);
  assert.deepEqual(result.error, ["Usage: node scripts/check-epss-threshold.mjs <trivy-report.json>..."]);
  assert.deepEqual(result.requests, []);
});

test("passes when every score is under the threshold and nothing is in CISA KEV", async (t) => {
  const paths = writeReports(t, [trivyReport([vulnerability("CVE-2026-0001"), vulnerability("CVE-2026-0002")])]);

  const result = await run(paths, { epss: { "CVE-2026-0001": 0.01, "CVE-2026-0002": 0.0213 }, kev: ["CVE-2020-9999"] });

  assert.equal(result.code, 0);
  assert.deepEqual(result.log, [
    "Scanned 2 unique CVEs from 1 Trivy report(s).",
    "EPSS threshold: 0.05; highest score: 0.02130.",
    "No scanned vulnerability exceeds the EPSS threshold or appears in CISA KEV.",
  ]);
  assert.deepEqual(result.error, []);
});

test("requests the sorted CVEs from the EPSS API and the catalog from CISA", async (t) => {
  const paths = writeReports(t, [trivyReport([vulnerability("CVE-2026-0002"), vulnerability("CVE-2026-0001")])]);

  const result = await run(paths, { epss: { "CVE-2026-0001": 0, "CVE-2026-0002": 0 } });

  const epssUrl = new URL(result.requests[0]);
  assert.equal(`${epssUrl.origin}${epssUrl.pathname}`, EPSS_URL);
  assert.equal(epssUrl.searchParams.get("cve"), "CVE-2026-0001,CVE-2026-0002");
  assert.equal(epssUrl.searchParams.get("limit"), "1000");
  assert.equal(result.requests[1], KEV_URL);
});

test("fails and prints the occurrences of a CVE above the threshold", async (t) => {
  const paths = writeReports(t, [trivyReport([vulnerability("CVE-2026-0001")], "api:1.0")]);

  const result = await run(paths, { epss: { "CVE-2026-0001": 0.5 } });

  assert.equal(result.code, 1);
  assert.deepEqual(result.error, [
    `EPSS 0.5 CVE-2026-0001: ${JSON.stringify([{ target: "api:1.0", package: "openssl", version: "3.0.1", severity: "HIGH" }])}`,
  ]);
  assert.ok(!result.log.some((line) => line.startsWith("No scanned")));
});

test("accepts a score exactly equal to the threshold", async (t) => {
  const paths = writeReports(t, [trivyReport([vulnerability("CVE-2026-0001")])]);

  assert.equal((await run(paths, { epss: { "CVE-2026-0001": 0.05 } })).code, 0);
});

test("fails for a known exploited CVE even with a low score", async (t) => {
  const paths = writeReports(t, [trivyReport([vulnerability("CVE-2026-0001")])]);

  const result = await run(paths, { epss: { "CVE-2026-0001": 0.001 }, kev: ["CVE-2026-0001"] });

  assert.equal(result.code, 1);
  assert.equal(result.error.length, 1);
  assert.match(result.error[0], /^CISA KEV CVE-2026-0001: \[\{"target":"app:latest"/);
});

test("maps a GHSA identifier to its CVE alias and groups duplicates across reports", async (t) => {
  const paths = writeReports(t, [
    trivyReport([vulnerability("GHSA-aaaa-bbbb-cccc", { Aliases: ["CVE-2026-0003"] })], "one"),
    trivyReport([vulnerability("CVE-2026-0003", { PkgName: "zlib" })], "two"),
  ]);

  const result = await run(paths, { epss: { "CVE-2026-0003": 0.9 } });

  assert.equal(result.code, 1);
  assert.equal(new URL(result.requests[0]).searchParams.get("cve"), "CVE-2026-0003");
  assert.deepEqual(result.log[0], "Scanned 1 unique CVEs from 2 Trivy report(s).");
  const occurrences = JSON.parse(result.error[0].slice(result.error[0].indexOf(": ") + 2));
  assert.deepEqual(
    occurrences.map((item) => [item.target, item.package]),
    [
      ["one", "openssl"],
      ["two", "zlib"],
    ],
  );
});

test("describes a vulnerability that lacks package details with placeholders", async (t) => {
  const report = { Results: [{ Vulnerabilities: [{ VulnerabilityID: "CVE-2026-0004" }] }, { Target: "empty" }] };
  const [path] = writeReports(t, [report]);

  const result = await run([path], { epss: { "CVE-2026-0004": 0.9 } });

  assert.deepEqual(JSON.parse(result.error[0].slice(result.error[0].indexOf(": ") + 2)), [
    { target: path, package: "unknown package", version: "unknown version", severity: "UNKNOWN" },
  ]);
});

test("passes a report without results and reports a highest score of zero", async (t) => {
  const paths = writeReports(t, [{}]);

  const result = await run(paths);

  assert.equal(result.code, 0);
  assert.equal(result.log[0], "Scanned 0 unique CVEs from 1 Trivy report(s).");
  assert.equal(result.log[1], "EPSS threshold: 0.05; highest score: 0.00000.");
});

test("queries the EPSS API in batches of 60 CVEs", async (t) => {
  const ids = Array.from({ length: 61 }, (_, index) => `CVE-2026-${String(index).padStart(4, "0")}`);
  const paths = writeReports(t, [trivyReport(ids.map((id) => vulnerability(id)))]);

  const result = await run(paths, { epss: Object.fromEntries(ids.map((id) => [id, 0.001])) });

  const batches = result.requests
    .filter((url) => url.startsWith(EPSS_URL))
    .map((url) => new URL(url).searchParams.get("cve").split(","));
  assert.deepEqual(
    batches.map((batch) => batch.length),
    [60, 1],
  );
  assert.equal(result.code, 0);
});

test("fails closed when EPSS returns no score for a CVE", async (t) => {
  const paths = writeReports(t, [trivyReport([vulnerability("CVE-2026-0001"), vulnerability("CVE-2026-0002")])]);

  const result = await run(paths, { epss: { "CVE-2026-0001": 0.01 } });

  assert.equal(result.code, 1);
  assert.deepEqual(result.error, [
    "Security threshold check failed: EPSS returned no score for 1 CVE(s): CVE-2026-0002",
  ]);
  assert.ok(!result.requests.includes(KEV_URL));
});

test("ignores EPSS rows that have no CVE or a non-numeric score", async (t) => {
  const paths = writeReports(t, [trivyReport([vulnerability("CVE-2026-0001")])]);
  const handler = (url) =>
    jsonResponse(
      url === KEV_URL
        ? {}
        : {
            data: [{ epss: "0.9" }, { cve: "CVE-2026-0001", epss: "n/a" }],
          },
    );

  const result = await run(paths, { handler });

  assert.equal(result.code, 1);
  assert.match(result.error[0], /EPSS returned no score for 1 CVE\(s\): CVE-2026-0001/);
});

test("treats an EPSS payload without data as missing scores", async (t) => {
  const paths = writeReports(t, [trivyReport([vulnerability("CVE-2026-0001")])]);

  const result = await run(paths, { handler: () => jsonResponse({}) });

  assert.equal(result.code, 1);
});

test("treats a CISA payload without vulnerabilities as an empty catalog", async (t) => {
  const paths = writeReports(t, [trivyReport([vulnerability("CVE-2026-0001")])]);
  const handler = (url) => jsonResponse(url === KEV_URL ? {} : { data: [{ cve: "CVE-2026-0001", epss: "0.001" }] });

  assert.equal((await run(paths, { handler })).code, 0);
});

test("retries a failed request after a growing delay and then succeeds", async (t) => {
  const paths = writeReports(t, [trivyReport([vulnerability("CVE-2026-0001")])]);
  const handler = (url, attempt) => {
    if (url === KEV_URL) return jsonResponse({ vulnerabilities: [] });
    if (attempt < 3) return jsonResponse({}, 503);
    return jsonResponse({ data: [{ cve: "CVE-2026-0001", epss: "0.001" }] });
  };

  const result = await run(paths, { handler });

  assert.equal(result.code, 0);
  assert.deepEqual(result.sleeps, [500, 1000]);
  assert.equal(result.requests.filter((url) => url.startsWith(EPSS_URL)).length, 3);
});

test("waits with the real timer between attempts when no sleep function is given", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const paths = writeReports(t, [trivyReport([vulnerability("CVE-2026-0001")])]);
  let epssCalls = 0;
  const fetch = async (url) => {
    if (url === KEV_URL) return jsonResponse({ vulnerabilities: [] });
    epssCalls += 1;
    return epssCalls === 1 ? jsonResponse({}, 502) : jsonResponse({ data: [{ cve: "CVE-2026-0001", epss: "0.001" }] });
  };

  let finished = false;
  const pending = checkEpssThreshold(paths, { fetch, log: () => {}, error: () => {} }).then((code) => {
    finished = true;
    return code;
  });
  while (!finished) {
    await new Promise((resolve) => setImmediate(resolve));
    t.mock.timers.tick(500);
  }

  assert.equal(await pending, 0);
  assert.equal(epssCalls, 2);
});

test("gives up after three failed attempts and reports the last error", async (t) => {
  const paths = writeReports(t, [trivyReport([vulnerability("CVE-2026-0001")])]);
  const handler = (url, attempt) => jsonResponse({}, 500 + attempt);

  const result = await run(paths, { handler });

  assert.equal(result.code, 1);
  assert.deepEqual(result.error, ["Security threshold check failed: HTTP 503"]);
  assert.deepEqual(result.sleeps, [500, 1000]);
  assert.equal(result.requests.length, 3);
});

test("retries a request that fails with a network error", async (t) => {
  const paths = writeReports(t, [trivyReport([vulnerability("CVE-2026-0001")])]);
  const handler = (url, attempt) => {
    if (url === KEV_URL) return jsonResponse({ vulnerabilities: [] });
    if (attempt === 1) throw new Error("socket hang up");
    return jsonResponse({ data: [{ cve: "CVE-2026-0001", epss: "0.001" }] });
  };

  const result = await run(paths, { handler });

  assert.equal(result.code, 0);
  assert.deepEqual(result.sleeps, [500]);
});

test("fails when a report is not valid JSON", async (t) => {
  const paths = writeReports(t, ["{not json"]);

  const result = await run(paths);

  assert.equal(result.code, 1);
  assert.match(result.error[0], /^Security threshold check failed: /);
  assert.deepEqual(result.requests, []);
});

test("fails when a report is missing", async () => {
  const result = await run([join(tmpdir(), "war-room-no-such-report.json")]);

  assert.equal(result.code, 1);
  assert.match(result.error[0], /ENOENT/);
});

test("fails when a vulnerability cannot be mapped to a CVE", async (t) => {
  const [path] = writeReports(t, [trivyReport([vulnerability("GHSA-aaaa-bbbb-cccc")])]);

  const result = await run([path]);

  assert.equal(result.code, 1);
  assert.equal(result.error[0], `Security threshold check failed: Cannot map GHSA-aaaa-bbbb-cccc to a CVE in ${path}`);
});

test("the command line prints usage and exits with 2 without reports", () => {
  const result = spawnSync(process.execPath, [script], {
    encoding: "utf8",
    env: { NODE_V8_COVERAGE: process.env.NODE_V8_COVERAGE },
  });

  assert.equal(result.status, 2);
  assert.equal(result.stderr, "Usage: node scripts/check-epss-threshold.mjs <trivy-report.json>...\n");
});

test("the command line fails on a report that cannot be read without reaching the network", (t) => {
  const [path] = writeReports(t, ["not json"]);

  const result = spawnSync(process.execPath, [script, path], {
    encoding: "utf8",
    env: { NODE_V8_COVERAGE: process.env.NODE_V8_COVERAGE },
  });

  assert.equal(result.status, 1);
  assert.match(result.stderr, /^Security threshold check failed: /);
});
