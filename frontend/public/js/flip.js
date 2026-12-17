/**
 * @fileoverview Modal open and close helpers. Modals appear and disappear at once, with no card-to-modal animation;
 * the functions keep the call sites that once drove that transition.
 */

/**
 * Cancels any pending close transition. Nothing is ever pending because modals close at once, so this is a no-op
 * kept for callers that reuse the modal while a close was requested.
 * @param {boolean} [_clearOrigin] - Whether to discard the card used for the previous modal transition.
 */
export function cancelPendingFlipClose(_clearOrigin = false) {}

/**
 * Shows the modal backdrop without a card transition.
 * @param {HTMLElement} cardEl - The card element in the grid.
 * @param {HTMLElement} modalEl - The modal container element.
 * @param {HTMLElement} backdropEl - The background overlay element.
 */
export function openWithFlip(cardEl, modalEl, backdropEl) {
  cancelPendingFlipClose();
  backdropEl.classList.add("active");
}

/**
 * Hides the modal at once, clears any animation styles, and then runs the callback.
 * @param {HTMLElement} modalEl - The modal container.
 * @param {HTMLElement} backdropEl - The background overlay.
 * @param {(() => void) | undefined} onComplete - Callback executed after the modal is hidden.
 */
export function closeWithFlip(modalEl, backdropEl, onComplete) {
  cancelPendingFlipClose();
  backdropEl.classList.remove("active");
  modalEl.classList.remove("modal-animating");
  modalEl.style.transition = "";
  modalEl.style.transform = "";
  modalEl.style.opacity = "";
  modalEl.style.borderRadius = "";
  if (onComplete) onComplete();
}
