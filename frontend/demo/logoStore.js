/** @fileoverview Finds the logo shown for a company in the demo, from the bundled assets or an imported backup. */

const DEMO_COMPANY_LOGOS = new Map([
  ["google", "google-g.png"],
  ["openai", "openai.svg"],
  ["nvidia", "nvidia-eye.png"],
  ["apple", "apple.svg"],
  ["microsoft", "microsoft.svg"],
  ["datadog", "datadog.svg"],
  ["meta", "meta.svg"],
  ["stripe", "stripe.svg"],
  ["spotify", "spotify.svg"],
  ["northstar labs", "northstar-labs.svg"],
  ["cedar systems", "cedar-systems.svg"],
  ["bluebird analytics", "bluebird-analytics.svg"],
  ["morrow design co.", "morrow-design.svg"],
  ["cinder analytics", "cinder-analytics.svg"],
  ["saffron labs", "saffron-labs.svg"],
  ["kestrel mobility", "kestrel-mobility.svg"],
  ["lattice grove", "lattice-grove.svg"],
  ["orbit foundry", "orbit-foundry.svg"],
  ["stonebridge health", "stonebridge-health.svg"],
  ["redfern commerce", "redfern-commerce.svg"],
  ["silverpath energy", "silverpath-energy.svg"],
  ["atlas harbor", "atlas-harbor.svg"],
]);

/** Local storage key under which demo company logos are cached. */
export const DEMO_LOGOS_STORAGE_KEY = "war-room-demo-company-logos-v1";
let cachedDemoLogos;

/**
 * Returns the bundled logo filename for a demo company.
 * @param {string} companyName - Name of the company, in any letter case.
 * @returns {string} The filename, or an empty string when none is bundled.
 */
export function getDemoLogoAsset(companyName) {
  return (
    DEMO_COMPANY_LOGOS.get(
      String(companyName || "")
        .toLowerCase()
        .trim(),
    ) || ""
  );
}

/**
 * Replaces the in-memory logo map after a backup import.
 * @param {Record<string, string>} logos - Logo URLs keyed by job ID.
 */
export function cacheDemoLogos(logos) {
  cachedDemoLogos = logos;
}

/**
 * Returns the browser-backed logo URL for a process.
 * @param {string} companyName - Name of the company.
 * @param {string} jobId - Identifier of the process.
 * @returns {string} The imported logo, the bundled logo, or an empty string when there is none.
 */
export function getDemoLogoUrl(companyName, jobId) {
  if (!cachedDemoLogos) {
    try {
      cachedDemoLogos = JSON.parse(window.localStorage.getItem(DEMO_LOGOS_STORAGE_KEY) || "{}");
    } catch {
      cachedDemoLogos = {};
    }
  }
  const importedLogo = cachedDemoLogos[jobId];
  if (typeof importedLogo === "string") return importedLogo;
  const asset = getDemoLogoAsset(companyName);
  return asset ? `/demo/assets/logos/${asset}` : "";
}
