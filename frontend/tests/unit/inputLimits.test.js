/**
 * @fileoverview Unit tests for the text limits the forms share with the backend.
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { INPUT_LIMITS } from "../../public/js/utils/inputLimits.js";
import { makeInlineEditable } from "../../public/js/inlineEdit.js";

/**
 * Reads a numeric constant from the backend's input limits block.
 * @param {string} name - Go constant name, such as MaxShortTextRunes.
 * @returns {number} Its value.
 */
function backendLimit(name) {
  const source = readFileSync(resolve(import.meta.dirname, "../../../backend/pkg/service/validate.go"), "utf8");
  const match = source.match(new RegExp(`\\b${name}\\s*=\\s*([0-9_]+)`));
  if (!match) throw new Error(`${name} is missing from backend/pkg/service/validate.go`);
  return Number(match[1].replaceAll("_", ""));
}

describe("input limits", () => {
  it("match the numbers the backend enforces", () => {
    expect(INPUT_LIMITS.shortText).toBe(backendLimit("MaxShortTextRunes"));
    expect(INPUT_LIMITS.longText).toBe(backendLimit("MaxLongTextRunes"));
    expect(INPUT_LIMITS.url).toBe(backendLimit("MaxURLRunes"));
    expect(INPUT_LIMITS.domain).toBe(backendLimit("MaxDomainRunes"));
  });

  it("cap what an inline editor accepts unless the editor sets its own limit", () => {
    /** @type {{ options: { multiline?: boolean, maxLength?: number }, limit: number }[]} */
    const cases = [
      { options: {}, limit: INPUT_LIMITS.shortText },
      { options: { multiline: true }, limit: INPUT_LIMITS.longText },
      { options: { maxLength: 100 }, limit: 100 },
    ];
    for (const { options, limit } of cases) {
      const element = document.createElement("div");
      element.textContent = "text";
      document.body.appendChild(element);
      makeInlineEditable(element, { ...options, onSave: () => {} });
      element.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
      const field = /** @type {HTMLInputElement | HTMLTextAreaElement} */ (
        element.parentElement.querySelector("input, textarea")
      );
      expect(field.maxLength).toBe(limit);
    }
  });
});
