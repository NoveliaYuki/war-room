/**
 * @fileoverview Reads the baseline exceptions of `backend/.golangci.yml` and finds the ones that no longer match a finding.
 *
 * The baseline is the block of `exclusions.rules` between the `# baseline-begin` and `# baseline-end` comment lines.
 * Every entry has the form `- path: <regexp>`, `linters: [<linter>]`, `text: <regexp>`.
 */

/**
 * @typedef {object} BaselineEntry One excluded finding.
 * @property {string} path - Regular expression for the file path.
 * @property {string} linter - Name of the linter.
 * @property {string} text - Regular expression for the finding text.
 */

/**
 * @typedef {object} Issue One finding from the JSON report of golangci-lint.
 * @property {string} FromLinter - Name of the linter.
 * @property {string} Text - Finding text.
 * @property {{ Filename: string }} Pos - File of the finding.
 */

const BEGIN = "# baseline-begin";
const END = "# baseline-end";
const ENTRY = /^\s*- path: (.+)\n\s+linters: \[([\w-]+)\]\n\s+text: (.+)$/gm;

/**
 * Splits a configuration into the baseline entries and the same configuration without them.
 * @param {string} config - Text of the golangci-lint configuration.
 * @returns {{ entries: BaselineEntry[], withoutBaseline: string }} The entries, and the configuration to audit with.
 * @throws {Error} When an entry in the block does not have the expected form.
 */
export function parseBaseline(config) {
  const lines = config.split("\n");
  const begin = lines.findIndex((line) => line.trim() === BEGIN);
  const end = lines.findIndex((line) => line.trim() === END);
  if (begin < 0 || end < begin) return { entries: [], withoutBaseline: config };
  const block = lines.slice(begin + 1, end).filter((line) => !line.trim().startsWith("#") && line.trim() !== "rules:");
  const text = block.join("\n");
  const entries = [...text.matchAll(ENTRY)].map(([, path, linter, pattern]) => ({ path, linter, text: pattern }));
  if (entries.length !== block.filter((line) => line.includes("- path:")).length) {
    throw new Error("a baseline entry in backend/.golangci.yml is not written as path, linters, text");
  }
  return { entries, withoutBaseline: [...lines.slice(0, begin), ...lines.slice(end + 1)].join("\n") };
}

/**
 * Lists the baseline entries that match none of the findings.
 * @param {BaselineEntry[]} entries - Entries of the baseline.
 * @param {Issue[]} issues - Findings of a run without the baseline.
 * @returns {string[]} One message per stale entry.
 */
export function findStaleEntries(entries, issues) {
  return entries
    .filter(
      (entry) =>
        !issues.some(
          (issue) =>
            issue.FromLinter === entry.linter &&
            new RegExp(entry.path).test(issue.Pos.Filename) &&
            new RegExp(entry.text).test(issue.Text),
        ),
    )
    .map((entry) => `stale baseline exception in backend/.golangci.yml: ${entry.linter} ${entry.path} ${entry.text}`);
}
