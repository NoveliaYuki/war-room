/**
 * @fileoverview Unit tests for the session check and the sign-in screen.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { checkSession, renderSignInView } from "../../public/js/auth/signInView.js";
import { t } from "../../public/js/i18n.js";

const fullPage = `
  <main class="app-container"></main>
  <div id="modal-backdrop" class="active"></div>
  <div id="detail-modal"><p>loading skeleton</p></div>
  <section id="sign-in-screen" hidden><p id="sign-in-message" data-i18n="signIn.message">Sign in</p></section>`;

/**
 * Puts a query string on the page URL.
 * @param {string} search - Query string to place on the page URL.
 */
function visitWithSearch(search) {
  window.history.replaceState({}, "", `/${search}`);
}

describe("session check", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("returns the signed-in user and asks the backend without caching", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ email: "me@example.com" }) });
    vi.stubGlobal("fetch", fetchMock);

    await expect(checkSession()).resolves.toEqual({ email: "me@example.com" });
    expect(fetchMock).toHaveBeenCalledWith("/api/auth/me", { credentials: "same-origin", cache: "no-store" });
  });

  it("returns null when the backend reports no session", async () => {
    const json = vi.fn();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 401, json }));

    await expect(checkSession()).resolves.toBeNull();
    expect(json).not.toHaveBeenCalled();
  });
});

describe("sign-in view", () => {
  beforeEach(() => {
    document.body.innerHTML = fullPage;
    visitWithSearch("");
  });

  afterEach(() => {
    visitWithSearch("");
  });

  it("hides the app, clears the loading overlay and shows the sign-in screen", () => {
    renderSignInView();

    expect(/** @type {HTMLElement} */ (document.querySelector(".app-container")).hidden).toBe(true);
    expect(document.querySelector("#modal-backdrop").classList.contains("active")).toBe(false);
    expect(document.querySelector("#detail-modal").innerHTML).toBe("");
    expect(/** @type {HTMLElement} */ (document.querySelector("#sign-in-screen")).hidden).toBe(false);
    expect(document.querySelector("#sign-in-message").textContent).toBe("Sign in");
  });

  it("explains a failed Google sign-in from the redirect query", () => {
    visitWithSearch("?google=error");

    renderSignInView();

    expect(document.querySelector("#sign-in-message").textContent).toBe(t("signIn.failed"));
    expect(t("signIn.failed")).not.toBe("signIn.failed");
  });

  it("keeps the default message for other google query values", () => {
    visitWithSearch("?google=connected");

    renderSignInView();

    expect(document.querySelector("#sign-in-message").textContent).toBe("Sign in");
  });

  it("still shows the screen when the page has no app container, backdrop or detail modal", () => {
    document.body.innerHTML = '<section id="sign-in-screen" hidden></section>';

    renderSignInView();

    expect(/** @type {HTMLElement} */ (document.querySelector("#sign-in-screen")).hidden).toBe(false);
  });

  it("does not fail when the sign-in screen is missing from the page", () => {
    document.body.innerHTML = fullPage.replace(/<section id="sign-in-screen"[\s\S]*<\/section>/, "");
    visitWithSearch("?google=error");

    expect(() => renderSignInView()).not.toThrow();
    expect(/** @type {HTMLElement} */ (document.querySelector(".app-container")).hidden).toBe(true);
    expect(document.querySelector("#detail-modal").innerHTML).toBe("");
  });

  it("does not fail when a failed sign-in has no message element to update", () => {
    document.body.innerHTML = '<section id="sign-in-screen" hidden></section>';
    visitWithSearch("?google=error");

    renderSignInView();

    expect(/** @type {HTMLElement} */ (document.querySelector("#sign-in-screen")).hidden).toBe(false);
  });
});
