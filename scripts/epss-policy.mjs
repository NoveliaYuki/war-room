/** @fileoverview The policy that decides which vulnerabilities fail the EPSS check. */

/** Maximum allowed EPSS probability for vulnerabilities in scanned components. */
export const EPSS_THRESHOLD = 0.05;

/**
 * Resolves a Trivy vulnerability identifier to its CVE alias.
 * @param {{ VulnerabilityID: string, Aliases?: string[] }} vulnerability - The Trivy vulnerability.
 * @param {string} reportPath - The report path, used in the error message.
 * @returns {string} The CVE identifier.
 * @throws {Error} When neither the identifier nor an alias is a CVE.
 */
export function resolveCVE(vulnerability, reportPath) {
  const aliases = [vulnerability.VulnerabilityID, ...(vulnerability.Aliases ?? [])];
  const cve = aliases.find((id) => /^CVE-\d{4}-\d+$/.test(id));
  if (!cve) throw new Error(`Cannot map ${vulnerability.VulnerabilityID} to a CVE in ${reportPath}`);
  return cve;
}

/**
 * Applies the EPSS threshold, score availability, and CISA KEV policy.
 * @param {string[]} cves - The CVE identifiers to evaluate.
 * @param {Map<string, { score: number }>} scores - EPSS scores by CVE.
 * @param {Set<string>} knownExploited - CVEs on the CISA known-exploited list.
 * @param {number} [threshold] - Highest EPSS score that is allowed.
 * @returns {{ missing: string[], aboveThreshold: string[], knownExploited: string[], highestScore: number }} The CVEs that break each rule and the highest score seen.
 */
export function evaluateVulnerabilities(cves, scores, knownExploited, threshold = EPSS_THRESHOLD) {
  return {
    missing: cves.filter((cve) => !scores.has(cve)),
    aboveThreshold: cves.filter((cve) => scores.get(cve)?.score > threshold),
    knownExploited: cves.filter((cve) => knownExploited.has(cve)),
    highestScore: Math.max(0, ...cves.map((cve) => scores.get(cve)?.score ?? 0)),
  };
}
