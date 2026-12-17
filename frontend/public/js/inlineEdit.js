/**
 * @fileoverview Inline editing of text elements, started by a double click (or a click, when requested) on the text.
 * Enter or leaving the field saves the change; Escape cancels it. Also parses typed salary ranges.
 */

import { t } from "./i18n.js";
import { INPUT_LIMITS } from "./utils/inputLimits.js";

/**
 * @typedef {object} InlineEditOptions
 * @property {() => string} [getValue] - Function returning the raw value to edit
 * @property {boolean} [multiline=false] - Whether to use a textarea instead of an input
 * @property {string} [placeholder=''] - Placeholder text for empty state
 * @property {number} [maxLength] - Maximum character length; defaults to the one-line or long-text form limit
 * @property {number} [rows] - Default rows for textarea
 * @property {string} [eventName='dblclick'] - Event that starts inline editing.
 * @property {boolean} [updateText=true] - Optimistically update element text immediately
 * @property {(val: string) => string} [formatDisplay] - Formatter function for display value
 * @property {(newValue: string) => Promise<void> | void} onSave - Callback when value is confirmed
 * @property {() => void} [onCancel] - Callback when edit is cancelled
 */

/**
 * Attaches double-click inline editing to a target DOM element.
 * An element whose title already explains editing carries data-edit-titled and keeps that title.
 *
 * @param {HTMLElement} element - The DOM element to make editable.
 * @param {InlineEditOptions} [options] - How to edit the element.
 */
export function makeInlineEditable(element, options = /** @type {InlineEditOptions} */ ({})) {
  if (!element) return;
  element.classList.add("editable-text");
  const eventName = options.eventName || "dblclick";
  element.dataset.editEvent = eventName;
  const editHint = t(eventName === "click" ? "inlineEdit.clickHint" : "inlineEdit.doubleClickHint");
  const existingTitle = element.getAttribute("title");
  if (!element.hasAttribute("data-edit-titled")) {
    element.title = existingTitle ? `${existingTitle} · ${editHint}` : editHint;
    element.setAttribute("data-edit-titled", "");
  }
  element.addEventListener(eventName, (event) => startInlineEditing(element, options, event));
}

/**
 * Resolves the current value before replacing the display with an editor.
 * @param {HTMLElement} element - The element being edited.
 * @param {InlineEditOptions} options - How the element is edited.
 * @returns {string} The raw value to put in the editor.
 */
function getInlineValue(element, options) {
  if (options.getValue) return options.getValue();
  return element.getAttribute("data-raw-value") ?? element.textContent.trim();
}

/**
 * Creates and configures an input control for the edit mode.
 * @param {string} rawValue - The value the editor starts with.
 * @param {InlineEditOptions} options - How the element is edited.
 * @returns {HTMLInputElement|HTMLTextAreaElement} A text input, or a textarea for multiline editing.
 */
function createInlineInput(rawValue, options) {
  const multiline = Boolean(options.multiline);
  const input = document.createElement(multiline ? "textarea" : "input");
  if (multiline) {
    input.className = "inline-edit-textarea";
    /** @type {HTMLTextAreaElement} */ (input).rows =
      options.rows || Math.max(3, Math.min(12, rawValue.split("\n").length + 1));
  } else {
    /** @type {HTMLInputElement} */ (input).type = "text";
    input.className = "inline-edit-input";
  }
  if (options.placeholder) input.placeholder = options.placeholder;
  input.maxLength = options.maxLength || (multiline ? INPUT_LIMITS.longText : INPUT_LIMITS.shortText);
  input.value = rawValue;
  return input;
}

/**
 * Displays a toast if the global toast function is available.
 * @param {string} message - Text to show.
 * @param {string} type - Toast kind, such as "success" or "error".
 * @param {number} duration - Milliseconds the toast stays visible.
 */
function showInlineToast(message, type, duration) {
  if (typeof window !== "undefined" && typeof window.showToast === "function") {
    window.showToast(message, type, duration);
  }
}

/**
 * Applies the edited display value while retaining the raw value attribute.
 * @param {HTMLElement} element - The element being edited.
 * @param {InlineEditOptions} options - How the element is edited.
 * @param {string} newValue - The confirmed value.
 */
function updateInlineDisplay(element, options, newValue) {
  if (options.updateText === false) return;
  if (options.formatDisplay) element.textContent = options.formatDisplay(newValue);
  else element.textContent = newValue || options.placeholder || "";
  element.setAttribute("data-raw-value", newValue);
}

/**
 * Creates the idempotent commit callback for one editor.
 * @param {HTMLElement} element - The element being edited.
 * @param {HTMLInputElement|HTMLTextAreaElement} input - The editor that replaces the element.
 * @param {string} rawValue - The value the editor started with.
 * @param {string} originalDisplay - The element's inline `display` value to restore.
 * @param {InlineEditOptions} options - How the element is edited.
 * @param {{ finished: boolean }} state - Shared flag that stops a second commit or cancel.
 * @returns {() => Promise<void>} Callback that saves a changed value and closes the editor.
 */
function createCommitHandler(element, input, rawValue, originalDisplay, options, state) {
  return async function commit() {
    if (state.finished) return;
    state.finished = true;
    const newValue = input.value.trim();
    input.remove();
    element.style.display = originalDisplay;
    element.removeAttribute("data-is-editing");
    if (newValue === rawValue) {
      options.onCancel?.();
      return;
    }
    updateInlineDisplay(element, options, newValue);
    try {
      await options.onSave?.(newValue);
      showInlineToast(t("inlineEdit.saved"), "success", 1200);
    } catch (error) {
      console.error("Failed to save inline edit:", error);
      showInlineToast(t("inlineEdit.saveFailed"), "error", 2000);
    }
  };
}

/**
 * Creates the idempotent cancel callback for one editor.
 * @param {HTMLElement} element - The element being edited.
 * @param {HTMLInputElement|HTMLTextAreaElement} input - The editor that replaces the element.
 * @param {string} originalDisplay - The element's inline `display` value to restore.
 * @param {InlineEditOptions} options - How the element is edited.
 * @param {{ finished: boolean }} state - Shared flag that stops a second commit or cancel.
 * @returns {() => void} Callback that closes the editor without saving.
 */
function createCancelHandler(element, input, originalDisplay, options, state) {
  return () => {
    if (state.finished) return;
    state.finished = true;
    input.remove();
    element.style.display = originalDisplay;
    element.removeAttribute("data-is-editing");
    options.onCancel?.();
  };
}

/**
 * Starts editing and attaches commit/cancel handlers.
 * @param {HTMLElement} element - The element being edited.
 * @param {InlineEditOptions} options - How the element is edited.
 * @param {Event} event - The click that started editing; its default action and propagation are stopped.
 */
function startInlineEditing(element, options, event) {
  event.preventDefault();
  event.stopPropagation();
  if (element.getAttribute("data-is-editing") === "true") return;
  element.setAttribute("data-is-editing", "true");
  const rawValue = getInlineValue(element, options);
  const input = createInlineInput(rawValue, options);
  const originalDisplay = element.style.display || "";
  element.style.display = "none";
  element.parentNode.insertBefore(input, element);
  input.focus();
  input.select();
  const state = { finished: false };
  const commit = createCommitHandler(element, input, rawValue, originalDisplay, options, state);
  const cancel = createCancelHandler(element, input, originalDisplay, options, state);
  bindInlineInputEvents(input, Boolean(options.multiline), commit, cancel);
}

/**
 * Binds keyboard and blur events to one inline editor.
 * @param {HTMLElement} input - The text input or textarea to bind.
 * @param {boolean} multiline - Whether Shift+Enter adds a line break instead of confirming.
 * @param {() => void} commit - Called on Enter or blur.
 * @param {() => void} cancel - Called on Escape.
 */
function bindInlineInputEvents(input, multiline, commit, cancel) {
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && (!multiline || !event.shiftKey)) {
      event.preventDefault();
      commit();
    } else if (event.key === "Escape") {
      event.preventDefault();
      cancel();
    }
  });
  input.addEventListener("blur", commit);
}

// Words that mark a single amount as the lower bound, in every supported language ("desde", "des de", "a partir de").
const LOWER_BOUND_WORDS = /(?:from|desde|des de|a partir|>|min|mín)/i;

/**
 * Turns "70.000", "70,000", "72,5", or "85,000.40" into a number string parseFloat reads correctly.
 * Groups of three digits after a dot or comma are thousands; any other last dot or comma is the decimal point.
 * @param {string} digits - Digits with optional dot or comma separators, without a trailing "k".
 * @returns {string} A string of digits with at most one decimal point.
 */
function normalizeSalaryNumber(digits) {
  if (/^\d{1,3}([.,])\d{3}(?:\1\d{3})*$/.test(digits)) return digits.replace(/[.,]/g, "");
  const decimal = Math.max(digits.lastIndexOf("."), digits.lastIndexOf(","));
  if (decimal < 0) return digits;
  return `${digits.slice(0, decimal).replace(/[.,]/g, "")}.${digits.slice(decimal + 1)}`;
}

/**
 * Parses user-typed salary input (e.g. "80k - 95k", "up to 90000", "€70,000–€85,000", "desde 70.000")
 * into schema-compatible fields: { salary_type, salary_min, salary_max }.
 *
 * @param {string} str - The text the user typed.
 * @returns {{ salary_type: string, salary_min: number|null, salary_max: number|null }} The salary type and the bounds found; a missing bound is null.
 */
export function parseSalaryInput(str) {
  if (!str) return { salary_type: "unknown", salary_min: null, salary_max: null };
  let cleaned = str.trim().toLowerCase();
  if (
    cleaned === "unknown" ||
    cleaned === "undisclosed" ||
    cleaned === "salary undisclosed" ||
    cleaned === "none" ||
    cleaned === "-"
  ) {
    return { salary_type: "unknown", salary_min: null, salary_max: null };
  }

  cleaned = cleaned.replace(/[$€£]/g, "").trim();

  const parseNum = (val) => {
    let digits = val.toLowerCase().replace(/[^0-9.,k]/g, "");
    const multiplier = digits.endsWith("k") ? 1000 : 1;
    digits = normalizeSalaryNumber(digits.replace(/k$/, ""));
    const n = parseFloat(digits) * multiplier;
    return Number.isFinite(n) ? Math.round(n) : null;
  };

  // Find all numbers with optional 'k'
  const matches = Array.from(cleaned.matchAll(/([\d.,]+k?)/gi))
    .map((m) => parseNum(m[1]))
    .filter((n) => n !== null && n > 0);

  if (matches.length >= 2) {
    const min = Math.min(matches[0], matches[1]);
    const max = Math.max(matches[0], matches[1]);
    return {
      salary_type: "limited",
      salary_min: min,
      salary_max: max,
    };
  }

  if (matches.length === 1) {
    const val = matches[0];
    const isMin = LOWER_BOUND_WORDS.test(cleaned);
    if (isMin) {
      return { salary_type: "no_max", salary_min: val, salary_max: null };
    }
    return { salary_type: "no_min", salary_min: null, salary_max: val };
  }

  return { salary_type: "unknown", salary_min: null, salary_max: null };
}
