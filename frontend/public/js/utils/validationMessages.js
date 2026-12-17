/**
 * @fileoverview Form validation bubbles in the selected language.
 * Browsers word their built-in bubbles in the browser's own language, so each failed field gets a translated message.
 */

import { getLocale, t } from "../i18n.js";

/**
 * Formats a numeric attribute for the selected language, or returns it unchanged.
 * @param {string | number} value - A field's min, max, step, minLength, or maxLength.
 * @returns {string | number} The number written with the language's digit grouping, or the value when it is not a number.
 */
function formatLimit(value) {
  const number = Number(value);
  return value !== "" && Number.isFinite(number) ? new Intl.NumberFormat(getLocale()).format(number) : value;
}

/**
 * Explains a field the user left empty.
 * @param {HTMLInputElement|HTMLSelectElement|HTMLTextAreaElement} field - The empty field.
 * @returns {string} "Choose" wording for options and selects, "required" wording for text.
 */
function missingMessage(field) {
  return field.type === "checkbox" || field.type === "radio" || field.tagName === "SELECT"
    ? t("validation.choose")
    : t("validation.required");
}

/**
 * Explains a value the browser could not accept as the field's type.
 * @param {HTMLInputElement|HTMLSelectElement|HTMLTextAreaElement} field - The field with a rejected value.
 * @returns {string} Wording for a URL, email address, number, or date, or a generic message.
 */
function typeMessage(field) {
  if (field.type === "url") return t("validation.url");
  if (field.type === "email") return t("validation.email");
  if (field.type === "number") return t("validation.number");
  if (field.type === "date") return t("validation.date");
  return t("validation.invalid");
}

/**
 * Returns the translated message for a field's current validity problem.
 *
 * @param {HTMLInputElement|HTMLSelectElement|HTMLTextAreaElement} field - A field that failed validation.
 * @returns {string} The message, or "" when the field is valid.
 */
export function validationMessage(field) {
  const { validity } = field;
  if (validity.valid) return "";
  if (validity.valueMissing) return missingMessage(field);
  if (validity.typeMismatch || validity.badInput) return typeMessage(field);
  return limitMessage(/** @type {HTMLInputElement} */ (field), validity);
}

/**
 * Explains a value outside the field's range, step, length, or pattern.
 * @param {HTMLInputElement} field - The field whose limits are quoted.
 * @param {ValidityState} validity - The field's validity flags.
 * @returns {string} The message for the first limit that was broken.
 */
function limitMessage(field, validity) {
  if (validity.rangeUnderflow) return t("validation.min", { min: formatLimit(field.min) });
  if (validity.rangeOverflow) return t("validation.max", { max: formatLimit(field.max) });
  if (validity.stepMismatch) return t("validation.step", { step: formatLimit(field.step) });
  if (validity.tooShort) return t("validation.tooShort", { min: formatLimit(field.minLength) });
  if (validity.tooLong) return t("validation.tooLong", { max: formatLimit(field.maxLength) });
  if (validity.patternMismatch) return t("validation.pattern");
  return t("validation.invalid");
}

/**
 * Clears a translated message so the browser checks the field afresh.
 * @param {any} field - The field to clear; anything without `setCustomValidity` is ignored.
 */
function clearMessage(field) {
  if (typeof field?.setCustomValidity === "function") field.setCustomValidity("");
}

/**
 * Clears every translated message in the form a submit button belongs to.
 * @param {{ target: any }} event - A click; its target may be a submit button, another element, or not an element.
 */
function clearFormMessages(event) {
  const button = event.target?.closest?.("button, input[type='submit'], input[type='image']");
  if (!button?.form || (button.type !== "submit" && button.type !== "image")) return;
  [...button.form.elements].forEach(clearMessage);
}

/**
 * Words the browser's validation bubbles in the selected language for every form in the document.
 *
 * @param {Document} [root] - The document to watch.
 */
export function bindValidationMessages(root = document) {
  // Set while the browser reports the problem; cleared on the next edit or submit so the field is checked again.
  root.addEventListener(
    "invalid",
    (event) => {
      const field = /** @type {HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement} */ (event.target);
      clearMessage(field);
      const message = validationMessage(field);
      if (message) field.setCustomValidity(message);
    },
    true,
  );
  root.addEventListener("input", (event) => clearMessage(event.target), true);
  root.addEventListener("change", (event) => clearMessage(event.target), true);
  root.addEventListener("click", clearFormMessages, true);
}
