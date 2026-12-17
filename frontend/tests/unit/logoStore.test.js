/**
 * @fileoverview Unit tests for the demo company logos: bundled assets and logos saved in the browser.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

const STORAGE_KEY = "war-room-demo-company-logos-v1";

/**
 * Loads a fresh copy of the logo store so its in-memory cache starts empty.
 * @returns {Promise<typeof import("../../demo/logoStore.js")>} The store module.
 */
async function loadLogoStore() {
  return /** @type {Promise<typeof import("../../demo/logoStore.js")>} */ (import("../../demo/logoStore.js"));
}

describe("demo company logos", () => {
  beforeEach(() => {
    vi.resetModules();
    window.localStorage.clear();
  });

  describe("bundled assets", () => {
    it("finds the bundled logo file for a demo company", async () => {
      const { getDemoLogoAsset } = await loadLogoStore();

      expect(getDemoLogoAsset("Google")).toBe("google-g.png");
      expect(getDemoLogoAsset("Morrow Design Co.")).toBe("morrow-design.svg");
    });

    it("ignores letter case and surrounding spaces in the company name", async () => {
      const { getDemoLogoAsset } = await loadLogoStore();

      expect(getDemoLogoAsset("  NVIDIA ")).toBe("nvidia-eye.png");
    });

    it.each([["Unknown Corp"], [""], [null], [undefined]])("has no logo for %j", async (name) => {
      const { getDemoLogoAsset } = await loadLogoStore();

      expect(getDemoLogoAsset(name)).toBe("");
    });
  });

  describe("logo URLs", () => {
    it("serves the bundled asset when no logo was imported", async () => {
      const { getDemoLogoUrl } = await loadLogoStore();

      expect(getDemoLogoUrl("Stripe", "job-1")).toBe("/demo/assets/logos/stripe.svg");
    });

    it("returns no URL for a company without a bundled asset", async () => {
      const { getDemoLogoUrl } = await loadLogoStore();

      expect(getDemoLogoUrl("Unknown Corp", "job-1")).toBe("");
    });

    it("prefers the logo saved for the process over the bundled asset", async () => {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ "job-1": "data:image/png;base64,AAAA" }));
      const { getDemoLogoUrl } = await loadLogoStore();

      expect(getDemoLogoUrl("Stripe", "job-1")).toBe("data:image/png;base64,AAAA");
      expect(getDemoLogoUrl("Stripe", "job-2")).toBe("/demo/assets/logos/stripe.svg");
    });

    it.each([[42], [null], [{ url: "x" }]])("ignores a saved logo that is not a string (%j)", async (saved) => {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ "job-1": saved }));
      const { getDemoLogoUrl } = await loadLogoStore();

      expect(getDemoLogoUrl("Spotify", "job-1")).toBe("/demo/assets/logos/spotify.svg");
    });

    it("reads the saved logos once and keeps using the cached copy", async () => {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ "job-1": "data:first" }));
      const { getDemoLogoUrl } = await loadLogoStore();

      expect(getDemoLogoUrl("Stripe", "job-1")).toBe("data:first");
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ "job-1": "data:second" }));

      expect(getDemoLogoUrl("Stripe", "job-1")).toBe("data:first");
    });

    it("falls back to the bundled assets when the saved logos are corrupt JSON", async () => {
      window.localStorage.setItem(STORAGE_KEY, "{not json");
      const { getDemoLogoUrl } = await loadLogoStore();

      expect(getDemoLogoUrl("Meta", "job-1")).toBe("/demo/assets/logos/meta.svg");
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ "job-1": "data:late" }));
      expect(getDemoLogoUrl("Meta", "job-1")).toBe("/demo/assets/logos/meta.svg");
    });

    it("replaces the cached logos after an import", async () => {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ "job-1": "data:old" }));
      const { cacheDemoLogos, getDemoLogoUrl } = await loadLogoStore();
      expect(getDemoLogoUrl("Stripe", "job-1")).toBe("data:old");

      cacheDemoLogos({ "job-2": "data:imported" });

      expect(getDemoLogoUrl("Stripe", "job-1")).toBe("/demo/assets/logos/stripe.svg");
      expect(getDemoLogoUrl("Stripe", "job-2")).toBe("data:imported");
    });

    it("uses imported logos instead of whatever browser storage holds", async () => {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ "job-1": "data:stored" }));
      const { cacheDemoLogos, getDemoLogoUrl } = await loadLogoStore();

      cacheDemoLogos({});

      expect(getDemoLogoUrl("Apple", "job-1")).toBe("/demo/assets/logos/apple.svg");
    });
  });
});
