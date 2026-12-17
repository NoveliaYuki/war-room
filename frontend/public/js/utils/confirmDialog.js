/**
 * @fileoverview A themed confirmation dialog that replaces the browser's own confirm() prompt.
 */

import { t } from "../i18n.js";

let dialogSequence = 0;

/**
 * Fills a dialog element with its title, message, and two buttons, without attaching it to the page.
 * @param {HTMLDialogElement} dialog - The empty dialog element to fill.
 * @param {object} content - What the dialog says.
 * @param {string} content.title - Heading text.
 * @param {string} content.message - Explanation under the heading.
 * @param {string} content.confirmLabel - Text of the confirming button.
 * @param {string} content.cancelLabel - Text of the cancelling button.
 * @param {boolean} content.danger - Whether the confirming button uses the destructive style.
 * @returns {{ dialog: HTMLDialogElement, cancelButton: HTMLButtonElement, confirmButton: HTMLButtonElement }} The dialog
 *   and the buttons that the caller wires up.
 */
function buildDialog(dialog, { title, message, confirmLabel, cancelLabel, danger }) {
  const sequence = ++dialogSequence;
  const titleId = `confirm-dialog-title-${sequence}`;
  const messageId = `confirm-dialog-message-${sequence}`;
  const heading = document.createElement("h2");
  heading.className = "app-confirm-title";
  heading.id = titleId;
  heading.textContent = title;
  const description = document.createElement("p");
  description.className = "app-confirm-message";
  description.id = messageId;
  description.textContent = message;
  const actions = document.createElement("div");
  actions.className = "app-confirm-actions";
  const cancelButton = document.createElement("button");
  cancelButton.className = "btn-secondary";
  cancelButton.type = "button";
  cancelButton.textContent = cancelLabel;
  const confirmButton = document.createElement("button");
  confirmButton.className = danger ? "btn-danger" : "btn-primary";
  confirmButton.type = "button";
  confirmButton.textContent = confirmLabel;
  actions.append(cancelButton, confirmButton);
  dialog.className = "app-confirm-dialog";
  dialog.setAttribute("aria-labelledby", titleId);
  dialog.setAttribute("aria-describedby", messageId);
  dialog.append(heading, description, actions);
  return { dialog, cancelButton, confirmButton };
}

/**
 * Tells whether a click on the dialog landed on its backdrop, outside the dialog's box.
 * @param {HTMLDialogElement} dialog - The open dialog.
 * @param {MouseEvent} event - The click, already known to target the dialog itself.
 * @returns {boolean} True when the pointer is outside the dialog's bounds.
 */
function isBackdropClick(dialog, event) {
  const bounds = dialog.getBoundingClientRect();
  return (
    event.clientX < bounds.left ||
    event.clientX > bounds.right ||
    event.clientY < bounds.top ||
    event.clientY > bounds.bottom
  );
}

/**
 * Opens the dialog and waits until the user confirms or dismisses it by any route.
 * @param {{ dialog: HTMLDialogElement, cancelButton: HTMLButtonElement, confirmButton: HTMLButtonElement }} parts - The
 *   dialog and its buttons from {@link buildDialog}.
 * @returns {Promise<boolean>} Resolves to true when confirmed, and to false for cancel, Escape, a backdrop click, or close.
 */
function showAndWait({ dialog, cancelButton, confirmButton }) {
  return new Promise((resolve) => {
    const returnFocusTo = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    let settled = false;
    const settle = (confirmed) => {
      if (settled) return;
      settled = true;
      if (dialog.open) dialog.close();
      dialog.remove();
      if (returnFocusTo?.isConnected) returnFocusTo.focus();
      resolve(confirmed);
    };
    cancelButton.addEventListener("click", () => settle(false));
    confirmButton.addEventListener("click", () => settle(true));
    dialog.addEventListener("cancel", (event) => {
      event.preventDefault();
      settle(false);
    });
    dialog.addEventListener("keydown", (event) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      settle(false);
    });
    dialog.addEventListener("close", () => settle(false));
    dialog.addEventListener("click", (event) => {
      if (event.target === dialog && isBackdropClick(dialog, event)) settle(false);
    });
    document.body.append(dialog);
    dialog.showModal();
    cancelButton.focus();
  });
}

/**
 * Shows a themed confirmation dialog and resolves to whether the action was confirmed.
 * @param {object} options - What to ask.
 * @param {string} options.title - Heading text.
 * @param {string} options.message - Explanation under the heading.
 * @param {string} [options.confirmLabel] - Text of the confirming button; defaults to "Continue".
 * @param {string} [options.cancelLabel] - Text of the cancelling button; defaults to "Cancel".
 * @param {boolean} [options.danger] - Whether the confirming button uses the destructive style.
 * @returns {Promise<boolean>} Resolves to true when the user confirms and to false when they dismiss the dialog.
 */
export function confirmAction({
  title,
  message,
  confirmLabel = t("common.continue"),
  cancelLabel = t("common.cancel"),
  danger = false,
}) {
  const dialog = document.createElement("dialog");
  if (typeof dialog.showModal !== "function") {
    return Promise.resolve(window.confirm(`${title}\n\n${message}`));
  }
  return showAndWait(buildDialog(dialog, { title, message, confirmLabel, cancelLabel, danger }));
}
