/**
 * @fileoverview Modal close helper. Modals disappear at once, with no card-to-modal animation; the function keeps the
 * call sites that once drove that transition.
 */

/**
 * Hides the modal at once, clears any animation styles, and then runs the callback.
 * @param {HTMLElement} modalEl - The modal container.
 * @param {HTMLElement} backdropEl - The background overlay.
 * @param {(() => void) | undefined} onComplete - Callback executed after the modal is hidden.
 */
export function closeWithFlip(modalEl, backdropEl, onComplete) {
  backdropEl.classList.remove("active");
  modalEl.classList.remove("modal-animating");
  modalEl.style.transition = "";
  modalEl.style.transform = "";
  modalEl.style.opacity = "";
  modalEl.style.borderRadius = "";
  if (onComplete) onComplete();
}
