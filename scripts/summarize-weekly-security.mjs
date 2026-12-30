/**
 * @fileoverview Summarizes weekly Trivy and OWASP ZAP JSON reports into Markdown and computes a stable finding
 * fingerprint so the workflow can keep one deduplicated GitHub issue without noisy updates.
 */

import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { basename } from "node:path";
import { runIfEntryPoint } from "./main-module.mjs";

const MAX_LISTED_FINDINGS = 40;
const SEVERITIES = ["CRITICAL", "HIGH", "MEDIUM", "LOW", "UNKNOWN"];
const ZAP_RISKS = ["High", "Medium", "Low", "Informational"];

/**
 * Removes control characters and bounds untrusted scanner labels.
 * @param {unknown} value - Raw string from a scanner report.
 * @param {string} fallback - Replacement when value is not a string.
 * @returns {string} Sanitized single-line label.
 */
function safeLabel(value, fallback) {
  const label = typeof value === "string" && value.trim() ? value : fallback;
  return label
    .replace(/[\u0000-\u001f\u007f-\u009f`|]/g, " ")
    .trim()
    .slice(0, 140);
}

/**
 * Parses CLI options for the summary script.
 * @param {string[]} argv - Raw command line arguments.
 * @returns {{ trivy: string[], zap?: string, out?: string, meta?: string }} Parsed paths.
 */
function parseArgs(argv) {
  const options = { trivy: [] };
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    const value = argv[index + 1];
    if (!value) throw new Error(`Missing value for ${flag}`);
    if (flag === "--trivy") options.trivy.push(value);
    else if (flag === "--zap") options.zap = value;
    else if (flag === "--out") options.out = value;
    else if (flag === "--meta") options.meta = value;
    else throw new Error(`Unknown option: ${flag}`);
    index += 1;
  }
  return options;
}

/**
 * Creates an empty severity counter object.
 * @returns {Record<string, number>} Zeroed counters keyed by severity.
 */
function emptyCounts() {
  return Object.fromEntries(SEVERITIES.map((severity) => [severity, 0]));
}

/**
 * Normalizes a Trivy severity value into a known bucket.
 * @param {unknown} raw - Raw severity string.
 * @returns {string} Normalized severity bucket.
 */
function normalizeSeverity(raw) {
  const upper = typeof raw === "string" ? raw.toUpperCase() : "UNKNOWN";
  return SEVERITIES.includes(upper) ? upper : "UNKNOWN";
}

/**
 * Collects vulnerabilities and misconfigurations from one Trivy JSON report.
 * @param {string} path - Path to the Trivy JSON file.
 * @returns {{ label: string, counts: Record<string, number>, findings: string[] }} Summary for one report.
 */
function summarizeTrivyFile(path) {
  const report = JSON.parse(readFileSync(path, "utf8"));
  const counts = emptyCounts();
  const findings = new Set();
  for (const result of report.Results ?? []) {
    for (const vuln of result.Vulnerabilities ?? []) {
      const severity = normalizeSeverity(vuln.Severity);
      counts[severity] += 1;
      const id = safeLabel(vuln.VulnerabilityID, "UNKNOWN-VULN");
      const pkg = safeLabel(vuln.PkgName, "unknown-pkg");
      findings.add(`trivy:${severity}:${id}:${pkg}`);
    }
    for (const misconfig of result.Misconfigurations ?? []) {
      const severity = normalizeSeverity(misconfig.Severity);
      counts[severity] += 1;
      const id = safeLabel(misconfig.ID, "UNKNOWN-CONFIG");
      const target = safeLabel(result.Target, "unknown-target");
      findings.add(`trivy-config:${severity}:${id}:${target}`);
    }
  }
  return { label: basename(path, ".json"), counts, findings: [...findings].sort() };
}

/**
 * Maps ZAP numeric risk codes to human-readable labels.
 * @param {unknown} code - ZAP riskcode string.
 * @returns {string} Risk bucket label.
 */
function zapRiskLabel(code) {
  if (code === "3") return "High";
  if (code === "2") return "Medium";
  if (code === "1") return "Low";
  return "Informational";
}

/**
 * Collects non-informational alert statistics from a ZAP baseline JSON report.
 * @param {string} path - Path to the ZAP JSON file.
 * @returns {{ counts: Record<string, number>, findings: string[] }} ZAP summary.
 */
function summarizeZapFile(path) {
  const report = JSON.parse(readFileSync(path, "utf8"));
  const counts = Object.fromEntries(ZAP_RISKS.map((risk) => [risk, 0]));
  const findings = new Set();
  for (const site of report.site ?? []) {
    for (const alert of site.alerts ?? []) {
      const risk = zapRiskLabel(String(alert.riskcode ?? "0"));
      counts[risk] += 1;
      if (risk !== "Informational") {
        const plugin = safeLabel(alert.pluginid, "unknown");
        const name = safeLabel(alert.name || alert.alert, "unnamed alert");
        findings.add(`zap:${risk}:${plugin}:${name}`);
      }
    }
  }
  return { counts, findings: [...findings].sort() };
}

/**
 * Formats Trivy report counts as a Markdown table.
 * @param {Array<{ label: string, counts: Record<string, number> }>} reports - Trivy summaries.
 * @returns {string[]} Markdown lines.
 */
function formatTrivySection(reports) {
  if (reports.length === 0) return [];
  const lines = [
    "### Trivy (full scan, including Medium and unfixed)",
    "",
    "| Report | CRITICAL | HIGH | MEDIUM | LOW | UNKNOWN |",
    "| --- | ---: | ---: | ---: | ---: | ---: |",
  ];
  for (const report of reports) {
    const row = SEVERITIES.map((severity) => report.counts[severity]).join(" | ");
    lines.push(`| ${safeLabel(report.label, "report")} | ${row} |`);
  }
  lines.push("");
  return lines;
}

/**
 * Formats ZAP alert counts as a Markdown table.
 * @param {{ counts: Record<string, number> } | undefined} zap - ZAP summary, when provided.
 * @returns {string[]} Markdown lines.
 */
function formatZapSection(zap) {
  if (!zap) return [];
  const row = ZAP_RISKS.map((risk) => zap.counts[risk]).join(" | ");
  return [
    "### OWASP ZAP baseline (passive, local Compose stack)",
    "",
    "| High | Medium | Low | Informational |",
    "| ---: | ---: | ---: | ---: |",
    `| ${row} |`,
    "",
  ];
}

/**
 * Formats the sorted finding identifiers list with a cap for readability.
 * @param {string[]} findings - Sorted unique finding identifiers.
 * @returns {string[]} Markdown lines.
 */
function formatFindingsList(findings) {
  if (findings.length === 0) return ["No actionable findings detected in the scanned reports.", ""];
  const lines = ["### Findings", ""];
  for (const finding of findings.slice(0, MAX_LISTED_FINDINGS)) {
    lines.push(`- \`${finding}\``);
  }
  if (findings.length > MAX_LISTED_FINDINGS) {
    lines.push(`- ...and ${findings.length - MAX_LISTED_FINDINGS} more (see workflow artifacts).`);
  }
  lines.push("");
  return lines;
}

/**
 * Builds the Markdown summary and metadata from parsed scanner files.
 * @param {{ trivy: string[], zap?: string }} options - Input report paths.
 * @returns {{ markdown: string, hasFindings: boolean, fingerprint: string, totalFindings: number }} Rendered result.
 */
export function buildWeeklySummary(options) {
  const trivyReports = options.trivy.map(summarizeTrivyFile);
  const zapReport = options.zap ? summarizeZapFile(options.zap) : undefined;
  const allFindings = [
    ...new Set([...trivyReports.flatMap((report) => report.findings), ...(zapReport?.findings ?? [])]),
  ].sort();
  const fingerprint = createHash("sha256").update(allFindings.join("\n")).digest("hex").slice(0, 16);
  const hasFindings = allFindings.length > 0;
  const lines = [
    "## Weekly security scan summary",
    "",
    `<!-- war-room-security-fingerprint: ${fingerprint} -->`,
    "",
    ...formatTrivySection(trivyReports),
    ...formatZapSection(zapReport),
    ...formatFindingsList(allFindings),
  ];
  return { markdown: lines.join("\n"), hasFindings, fingerprint, totalFindings: allFindings.length };
}

/**
 * CLI entry point for summarizing weekly security scan reports.
 * @param {string[]} [argv] - Command line arguments.
 * @param {{ log?: (message: string) => void, error?: (message: string) => void }} [deps] - Output sinks.
 * @returns {number} Exit code.
 */
export function summarizeWeeklySecurity(argv = process.argv.slice(2), deps = {}) {
  const { log = console.log, error = console.error } = deps;
  try {
    const options = parseArgs(argv);
    if (options.trivy.length === 0 && !options.zap) {
      error(
        "Usage: node scripts/summarize-weekly-security.mjs [--trivy <file>...] [--zap <file>] [--out <md>] [--meta <json>]",
      );
      return 2;
    }
    const result = buildWeeklySummary(options);
    if (options.out) writeFileSync(options.out, result.markdown, "utf8");
    if (options.meta) {
      writeFileSync(
        options.meta,
        `${JSON.stringify({
          hasFindings: result.hasFindings,
          fingerprint: result.fingerprint,
          totalFindings: result.totalFindings,
        })}\n`,
        "utf8",
      );
    }
    if (!options.out) log(result.markdown);
    return 0;
  } catch (failure) {
    error(`Weekly security summary failed: ${failure.message}`);
    return 1;
  }
}

await runIfEntryPoint(import.meta.url, summarizeWeeklySecurity);
