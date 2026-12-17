/**
 * @fileoverview Compares lint findings with the recorded exceptions in `frontend/lint-exceptions.json`.
 *
 * An exception allows an exact number of findings of one rule in one file. A finding beyond that number fails, and so
 * does a recorded number that is higher than the findings left, so fixing code always shrinks the list.
 */

/**
 * @typedef {object} Finding One problem reported by a lint tool.
 * @property {string} rule - Rule identifier.
 * @property {string} file - File path relative to the repository root, with forward slashes.
 * @property {number} line - Line of the problem.
 * @property {string} message - Description from the tool.
 */

/**
 * @typedef {Record<string, Record<string, number>>} Exceptions Allowed finding counts, keyed by rule and then by file.
 */

/**
 * Counts findings per rule and file.
 * @param {Finding[]} findings - Findings from one tool.
 * @returns {Map<string, Map<string, Finding[]>>} Findings grouped by rule and then by file.
 */
function groupFindings(findings) {
  const groups = new Map();
  for (const finding of findings) {
    if (!groups.has(finding.rule)) groups.set(finding.rule, new Map());
    const files = groups.get(finding.rule);
    if (!files.has(finding.file)) files.set(finding.file, []);
    files.get(finding.file).push(finding);
  }
  return groups;
}

/**
 * Formats a finding for the report.
 * @param {Finding} finding - The finding to format.
 * @returns {string} A `file:line: rule message` line.
 */
function describeFinding(finding) {
  return `${finding.file}:${finding.line}: ${finding.rule} ${finding.message}`;
}

/**
 * Checks findings against the recorded exceptions.
 * @param {Finding[]} findings - Findings from one tool.
 * @param {Exceptions} recorded - Exceptions recorded for that tool.
 * @param {(file: string) => boolean} fileExists - Whether a repository file exists.
 * @returns {string[]} Failure messages; empty when findings and exceptions agree exactly.
 */
export function checkExceptions(findings, recorded, fileExists) {
  const failures = [];
  const groups = groupFindings(findings);
  for (const [rule, files] of groups) {
    for (const [file, list] of files) {
      const allowed = recorded[rule]?.[file] ?? 0;
      if (list.length <= allowed) continue;
      if (allowed > 0) failures.push(`${file}: ${rule} has ${list.length} findings, ${allowed} recorded as exceptions`);
      failures.push(...list.map(describeFinding));
    }
  }
  for (const [rule, files] of Object.entries(recorded)) {
    for (const [file, allowed] of Object.entries(files)) {
      failures.push(...describeStale(rule, file, allowed, groups.get(rule)?.get(file)?.length ?? 0, fileExists));
    }
  }
  return failures;
}

/**
 * Describes a recorded exception that no longer matches the findings.
 * @param {string} rule - Rule identifier.
 * @param {string} file - File path of the exception.
 * @param {number} allowed - Recorded count.
 * @param {number} found - Findings left.
 * @param {(file: string) => boolean} fileExists - Whether a repository file exists.
 * @returns {string[]} Zero or one failure message.
 */
function describeStale(rule, file, allowed, found, fileExists) {
  if (!fileExists(file)) return [`stale exception: ${file} does not exist (${rule}); remove it`];
  if (found === 0) return [`stale exception: ${file} has no ${rule} findings left; remove it`];
  if (found < allowed) return [`stale exception: ${file} ${rule} records ${allowed} but ${found} remain; lower it`];
  return [];
}

/**
 * Lowers the recorded counts to the findings that remain and drops exceptions that are fixed.
 * @param {Finding[]} findings - Findings from one tool.
 * @param {Exceptions} recorded - Exceptions recorded for that tool.
 * @returns {{ exceptions: Exceptions, refused: string[] }} The tightened exceptions, and the findings that exceed their
 *   recorded count; exceptions are never raised or added, so a refusal means the code must be fixed instead.
 */
export function tightenExceptions(findings, recorded) {
  const refused = [];
  const exceptions = {};
  const groups = groupFindings(findings);
  for (const [rule, files] of groups) {
    for (const [file, list] of files) {
      if (list.length > (recorded[rule]?.[file] ?? 0)) refused.push(...list.map(describeFinding));
    }
  }
  for (const [rule, files] of Object.entries(recorded).sort(([a], [b]) => a.localeCompare(b))) {
    for (const [file, allowed] of Object.entries(files).sort(([a], [b]) => a.localeCompare(b))) {
      const remaining = Math.min(allowed, groups.get(rule)?.get(file)?.length ?? 0);
      if (remaining > 0) (exceptions[rule] ||= {})[file] = remaining;
    }
  }
  return { exceptions, refused };
}
