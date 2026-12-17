/**
 * @fileoverview Fails when a vulnerability in a Trivy report is on the CISA known-exploited list, has no EPSS score, or
 * scores above the EPSS threshold. Usage: `node scripts/check-epss-threshold.mjs <trivy-report.json>...`.
 */

import { readFile } from "node:fs/promises";
import { EPSS_THRESHOLD, evaluateVulnerabilities, resolveCVE } from "./epss-policy.mjs";
import { runIfEntryPoint } from "./main-module.mjs";

const EPSS_URL = "https://api.first.org/data/v1/epss";
const KEV_URL = "https://www.cisa.gov/sites/default/files/feeds/known_exploited_vulnerabilities.json";
const EPSS_BATCH_SIZE = 60;
const FETCH_ATTEMPTS = 3;

/**
 * @typedef {object} Occurrence
 * @property {string} target - The scanned target that contains the package.
 * @property {string} package - The affected package name.
 * @property {string} version - The installed package version.
 * @property {string} severity - The Trivy severity.
 */

/**
 * @typedef {object} Network
 * @property {(url: string, init?: object) => Promise<{ ok: boolean, status: number, json: () => Promise<any> }>} fetch - Fetches a URL.
 * @property {(milliseconds: number) => Promise<void>} sleep - Waits between retries.
 */

/**
 * Waits for the given time.
 * @param {number} milliseconds - The delay.
 * @returns {Promise<void>} Resolves after the delay.
 */
function delay(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

/**
 * Adds one Trivy vulnerability to the occurrences grouped by CVE.
 * @param {Map<string, Occurrence[]>} vulnerabilities - The occurrences by CVE.
 * @param {any} result - The Trivy result that contains the vulnerability.
 * @param {any} vulnerability - The Trivy vulnerability.
 * @param {string} path - The report path, used in error messages.
 */
function recordVulnerability(vulnerabilities, result, vulnerability, path) {
  const cve = resolveCVE(vulnerability, path);
  const occurrences = vulnerabilities.get(cve) ?? [];
  occurrences.push({
    target: result.Target ?? path,
    package: vulnerability.PkgName ?? "unknown package",
    version: vulnerability.InstalledVersion ?? "unknown version",
    severity: vulnerability.Severity ?? "UNKNOWN",
  });
  vulnerabilities.set(cve, occurrences);
}

/**
 * Reads the vulnerabilities of one Trivy report.
 * @param {string} path - The report path.
 * @param {Map<string, Occurrence[]>} vulnerabilities - The occurrences by CVE, updated in place.
 */
async function readReport(path, vulnerabilities) {
  const report = JSON.parse(await readFile(path, "utf8"));
  for (const result of report.Results ?? []) {
    for (const vulnerability of result.Vulnerabilities ?? []) {
      recordVulnerability(vulnerabilities, result, vulnerability, path);
    }
  }
}

/**
 * Reads several Trivy reports into occurrences grouped by CVE.
 * @param {string[]} paths - The report paths.
 * @returns {Promise<Map<string, Occurrence[]>>} The occurrences by CVE.
 */
async function readReports(paths) {
  const vulnerabilities = new Map();
  for (const path of paths) await readReport(path, vulnerabilities);
  return vulnerabilities;
}

/**
 * Fetches a JSON document, retrying a failed request.
 * @param {string} url - The address to fetch.
 * @param {Network} network - The fetch and sleep functions.
 * @returns {Promise<any>} The parsed JSON.
 */
async function fetchJSON(url, network) {
  let lastError;
  for (let attempt = 0; attempt < FETCH_ATTEMPTS; attempt += 1) {
    try {
      const response = await network.fetch(url, { signal: AbortSignal.timeout(20000) });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return await response.json();
    } catch (error) {
      lastError = error;
      if (attempt < FETCH_ATTEMPTS - 1) await network.sleep(500 * (attempt + 1));
    }
  }

  throw lastError;
}

/**
 * Reads the EPSS score of each CVE in batches.
 * @param {string[]} cves - The CVE identifiers.
 * @param {Network} network - The fetch and sleep functions.
 * @returns {Promise<Map<string, { score: number, date: string }>>} The scores by CVE.
 */
async function readEPSS(cves, network) {
  const scores = new Map();
  for (let start = 0; start < cves.length; start += EPSS_BATCH_SIZE) {
    const params = new URLSearchParams({ cve: cves.slice(start, start + EPSS_BATCH_SIZE).join(","), limit: "1000" });
    const payload = await fetchJSON(`${EPSS_URL}?${params}`, network);
    for (const item of payload.data ?? []) {
      const score = Number(item.epss);
      if (item.cve && Number.isFinite(score)) scores.set(item.cve, { score, date: item.date });
    }
  }
  return scores;
}

/**
 * Reads the CISA known exploited vulnerability catalog.
 * @param {Network} network - The fetch and sleep functions.
 * @returns {Promise<Set<string>>} The CVE identifiers in the catalog.
 */
async function readKnownExploitedVulnerabilities(network) {
  const payload = await fetchJSON(KEV_URL, network);
  return new Set((payload.vulnerabilities ?? []).map((item) => item.cveID));
}

/**
 * Applies the EPSS and CISA policy to the scanned CVEs and prints the verdict.
 * @param {Map<string, Occurrence[]>} vulnerabilities - The occurrences by CVE.
 * @param {number} reportCount - The number of scanned reports.
 * @param {Network} network - The fetch and sleep functions.
 * @param {{ log: (message: string) => void, error: (message: string) => void }} output - The message sinks.
 * @returns {Promise<number>} The process exit code.
 */
async function enforcePolicy(vulnerabilities, reportCount, network, output) {
  const cves = [...vulnerabilities.keys()].sort();
  const scores = await readEPSS(cves, network);
  const missingScores = evaluateVulnerabilities(cves, scores, new Set()).missing;
  if (missingScores.length > 0) {
    throw new Error(`EPSS returned no score for ${missingScores.length} CVE(s): ${missingScores.join(", ")}`);
  }

  const knownExploited = await readKnownExploitedVulnerabilities(network);
  const policy = evaluateVulnerabilities(cves, scores, knownExploited);

  output.log(`Scanned ${cves.length} unique CVEs from ${reportCount} Trivy report(s).`);
  output.log(`EPSS threshold: ${EPSS_THRESHOLD}; highest score: ${policy.highestScore.toFixed(5)}.`);

  for (const cve of policy.aboveThreshold) {
    output.error(`EPSS ${scores.get(cve).score} ${cve}: ${JSON.stringify(vulnerabilities.get(cve))}`);
  }
  for (const cve of policy.knownExploited) {
    output.error(`CISA KEV ${cve}: ${JSON.stringify(vulnerabilities.get(cve))}`);
  }

  if (policy.aboveThreshold.length > 0 || policy.knownExploited.length > 0) return 1;
  output.log("No scanned vulnerability exceeds the EPSS threshold or appears in CISA KEV.");
  return 0;
}

/**
 * Fails when a scanned vulnerability exceeds the EPSS threshold or is in CISA KEV.
 * @param {string[]} [reportPaths] - The Trivy report paths; defaults to the command line arguments.
 * @param {{ fetch?: Network['fetch'], sleep?: Network['sleep'], log?: (message: string) => void, error?: (message: string) => void }} [deps] - Overridable inputs and outputs.
 * @returns {Promise<number>} The process exit code.
 */
export async function checkEpssThreshold(reportPaths = process.argv.slice(2), deps = {}) {
  const { fetch = globalThis.fetch, sleep = delay, log = console.log, error = console.error } = deps;
  if (reportPaths.length === 0) {
    error("Usage: node scripts/check-epss-threshold.mjs <trivy-report.json>...");
    return 2;
  }

  try {
    const vulnerabilities = await readReports(reportPaths);
    return await enforcePolicy(vulnerabilities, reportPaths.length, { fetch, sleep }, { log, error });
  } catch (failure) {
    error(`Security threshold check failed: ${failure.message}`);
    return 1;
  }
}

await runIfEntryPoint(import.meta.url, checkEpssThreshold);
