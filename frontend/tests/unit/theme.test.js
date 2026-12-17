/**
 * @fileoverview Unit tests for the early theme selection that runs before the app loads.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

/** Runs the classic theme script, which has no exports, once more in the current module registry. */
const themeScript = "../../public/js/theme.js";
const runThemeScript = () => import(/* @vite-ignore */ themeScript);

describe("early theme selection", () => {
  beforeEach(() => {
    vi.resetModules();
    delete document.documentElement.dataset.theme;
  });

  it.each(["dark", "light"])("applies a saved %s theme before paint", async (theme) => {
    vi.spyOn(window.localStorage, "getItem").mockReturnValue(theme);
    await runThemeScript();
    expect(document.documentElement.dataset.theme).toBe(theme);
  });

  it("leaves system selection in control for an invalid saved value", async () => {
    vi.spyOn(window.localStorage, "getItem").mockReturnValue("system");
    await runThemeScript();
    expect(document.documentElement.dataset.theme).toBeUndefined();
  });

  it("leaves system selection in control when storage is unavailable", async () => {
    vi.spyOn(window.localStorage, "getItem").mockImplementation(() => {
      throw new Error("storage unavailable");
    });
    await runThemeScript();
    expect(document.documentElement.dataset.theme).toBeUndefined();
  });
});
