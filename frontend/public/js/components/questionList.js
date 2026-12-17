/**
 * @fileoverview Interview question list of one stage: renders the questions with their answer notes, adds and deletes
 *   them, and reorders them by dragging a handle with a mouse, pen, or finger.
 */

import { showToast } from "../utils/toast.js";
import { escapeHtml, escapeAttr } from "../utils/sanitize.js";
import { api } from "../api.js";
import { icon } from "../icons.js";
import { t } from "../i18n.js";

const EDGE_THRESHOLD_PX = 40;
const MAX_AUTOSCROLL_PX = 10;

/**
 * Moves a placeholder before a target only when its position would change.
 *
 * @param {HTMLElement} listEl - The questions list.
 * @param {HTMLElement} placeholder - The drop placeholder.
 * @param {Element} target - The item the placeholder should precede.
 */
function movePlaceholderBefore(listEl, placeholder, target) {
  if (placeholder.nextElementSibling !== target) listEl.insertBefore(placeholder, target);
}

/**
 * Appends a placeholder only when it is not already last.
 *
 * @param {HTMLElement} listEl - The questions list.
 * @param {HTMLElement} placeholder - The drop placeholder.
 */
function appendPlaceholder(listEl, placeholder) {
  if (placeholder.nextElementSibling !== null) listEl.appendChild(placeholder);
}

/**
 * Returns whether the dragged item has crossed above the first item.
 *
 * @param {number} midY - Vertical middle of the dragged item.
 * @param {number} top - Top edge of the dragged item.
 * @param {DOMRect} firstRect - Bounds of the first item in the list.
 * @returns {boolean} True when the middle is above the first item's middle, or the top reached its top edge.
 */
function crossedTopBoundary(midY, top, firstRect) {
  return midY < firstRect.top + firstRect.height / 2 || top <= firstRect.top;
}

/**
 * Returns whether the dragged item has crossed below the last item.
 *
 * @param {number} midY - Vertical middle of the dragged item.
 * @param {number} bottom - Bottom edge of the dragged item.
 * @param {DOMRect} lastRect - Bounds of the last item in the list.
 * @returns {boolean} True when the middle is below the last item's middle, or the bottom reached its bottom edge.
 */
function crossedBottomBoundary(midY, bottom, lastRect) {
  return midY > lastRect.top + lastRect.height / 2 || bottom >= lastRect.bottom;
}

/**
 * Records the scroll offsets of el's scrolled ancestors and returns a function
 * that puts them back. WebKit can shift a scroller while a dragged item is
 * swapped for its placeholder, which would move the list under the finger.
 *
 * @param {Element} el - Element whose scrolled ancestors are recorded.
 * @returns {() => void} Restores every recorded offset that has changed.
 */
function captureAncestorScroll(el) {
  const offsets = [];
  for (let node = el; node; node = node.parentElement) {
    if (node.scrollTop) offsets.push([node, node.scrollTop]);
  }
  return () =>
    offsets.forEach(([node, top]) => {
      if (node.scrollTop !== top) node.scrollTop = top;
    });
}

/**
 * Places a placeholder before the first item below the dragged midpoint.
 *
 * @param {Element[]} items - The items other than the dragged one, in list order.
 * @param {HTMLElement} listEl - The questions list.
 * @param {HTMLElement} placeholder - The drop placeholder.
 * @param {number} midY - Vertical middle of the dragged item.
 * @returns {boolean} True when an item below the midpoint was found; false when the placeholder belongs last.
 */
function placeBetweenItems(items, listEl, placeholder, midY) {
  for (const target of items) {
    const rect = target.getBoundingClientRect();
    if (midY < rect.top + rect.height / 2) {
      movePlaceholderBefore(listEl, placeholder, target);
      return true;
    }
  }
  return false;
}

/**
 * Creates the row of one question: its text, delete and drag buttons, and an answer box.
 *
 * @param {Record<string, any>} q - The question record.
 * @param {(() => void)|undefined} onUpdated - Called after the question is deleted.
 * @returns {HTMLElement} The row element.
 */
function createQuestionItem(q, onUpdated) {
  const itemEl = document.createElement("div");
  itemEl.className = "question-item";

  const rowTop = document.createElement("div");
  rowTop.className = "question-row-top";

  const textEl = document.createElement("div");
  textEl.className = "question-text";
  textEl.textContent = q.question;

  const actionsGroup = document.createElement("div");
  actionsGroup.style.display = "flex";
  actionsGroup.style.alignItems = "center";
  actionsGroup.style.gap = "4px";

  const delBtn = document.createElement("button");
  delBtn.className = "question-delete-btn";
  delBtn.innerHTML = icon("close", 11);
  delBtn.title = t("questions.delete");
  delBtn.addEventListener("click", async () => {
    try {
      await api.deleteQuestion(q.id);
      if (onUpdated) onUpdated();
    } catch (err) {
      showToast(err.message, "error");
    }
  });

  const dragHandle = document.createElement("button");
  dragHandle.type = "button";
  dragHandle.className = "question-drag-handle q-grip";
  dragHandle.innerHTML = icon("gripLines", 14);
  dragHandle.title = t("questions.dragHint");
  dragHandle.setAttribute("aria-label", t("questions.reorder"));

  actionsGroup.appendChild(delBtn);
  actionsGroup.appendChild(dragHandle);

  rowTop.appendChild(textEl);
  rowTop.appendChild(actionsGroup);
  itemEl.appendChild(rowTop);
  itemEl.setAttribute("data-qid", q.id);

  const answerBox = document.createElement("textarea");
  answerBox.className = "question-answer-box";
  answerBox.placeholder = t("questions.answerPlaceholder");
  answerBox.value = q.answer_notes || "";

  answerBox.addEventListener("change", async () => {
    try {
      await api.updateQuestion(q.id, { answer_notes: answerBox.value });
    } catch (err) {
      showToast(err.message, "error");
    }
  });

  itemEl.appendChild(answerBox);
  return itemEl;
}

/**
 * Creates the form that adds a question to a stage.
 *
 * @param {string} stageId - The stage that receives the question.
 * @param {(() => void)|undefined} onUpdated - Called after the question is added.
 * @returns {HTMLFormElement} The form element.
 */
function createAddQuestionForm(stageId, onUpdated) {
  const form = document.createElement("form");
  form.className = "add-question-form";
  form.innerHTML = `
    <input type="text" class="add-question-input" placeholder="${escapeAttr(t("questions.addPlaceholder"))}" required />
    <button type="submit" class="btn-add-question inline-icon-text">${icon("plus", 11)} ${escapeHtml(t("common.add"))}</button>
  `;

  form.addEventListener("submit", async (e) => {
    try {
      e.preventDefault();
      const input = /** @type {HTMLInputElement} */ (form.querySelector(".add-question-input"));
      const val = input.value.trim();
      if (!val) return;

      await api.createQuestion({
        stage_id: stageId,
        question: val,
        answer_notes: "",
      });

      input.value = "";
      if (onUpdated) onUpdated();
    } catch (err) {
      showToast(err.message, "error");
    }
  });
  return form;
}

/**
 * Renders the question list and creation form for a specific stage.
 *
 * @param {string} stageId - The parent stage identifier.
 * @param {Array<Record<string, any>>} questions - Array of question records.
 * @param {(() => void)|undefined} onUpdated - Callback when questions are added, modified, or removed.
 * @returns {HTMLElement} The rendered DOM element.
 */
export function renderQuestionList(stageId, questions = [], onUpdated) {
  const container = document.createElement("div");
  container.className = "stage-questions-section";

  const header = document.createElement("div");
  header.className = "questions-header";
  header.innerHTML = `
    <span>${escapeHtml(t("questions.headerCount", { count: questions.length }))}</span>
  `;
  container.appendChild(header);

  const listEl = document.createElement("div");
  listEl.className = "questions-list";
  questions.forEach((q) => listEl.appendChild(createQuestionItem(q, onUpdated)));

  enableQuestionReordering(listEl, stageId, onUpdated);

  container.appendChild(listEl);
  container.appendChild(createAddQuestionForm(stageId, onUpdated));
  return container;
}

/**
 * Lists the question IDs in their current order.
 *
 * @param {HTMLElement} listEl - The questions list.
 * @returns {string[]} The `data-qid` of every item, in list order.
 */
function questionOrder(listEl) {
  return Array.from(listEl.querySelectorAll(".question-item"))
    .map((el) => el.getAttribute("data-qid"))
    .filter(Boolean);
}

/**
 * Creates the empty box that marks where the dragged item will land.
 *
 * @param {DOMRect} rect - Bounds of the dragged item, which the placeholder matches.
 * @returns {HTMLElement} The placeholder, not yet in the list.
 */
function createDropPlaceholder(rect) {
  const placeholder = document.createElement("div");
  placeholder.className = "question-drop-placeholder";
  placeholder.style.height = `${rect.height}px`;
  placeholder.style.width = "100%";
  placeholder.style.boxSizing = "border-box";
  return placeholder;
}

/**
 * Lifts an item out of the list so it can follow the pointer.
 *
 * @param {HTMLElement} item - The dragged item.
 * @param {DOMRect} rect - Bounds of the item before it is lifted.
 */
function liftItem(item, rect) {
  item.classList.add("is-dragging");
  item.style.position = "fixed";
  item.style.width = `${rect.width}px`;
  item.style.left = `${rect.left}px`;
  item.style.top = `${rect.top}px`;
  item.style.zIndex = "10000";
  item.style.margin = "0";
  item.style.pointerEvents = "none";
  item.style.boxSizing = "border-box";
  document.body.appendChild(item);
}

/**
 * Puts a dragged item back into the list at the placeholder and clears its drag styles.
 *
 * @param {HTMLElement} listEl - The questions list.
 * @param {HTMLElement} item - The dragged item.
 * @param {HTMLElement} placeholder - The drop placeholder, which is removed.
 */
function dropItem(listEl, item, placeholder) {
  const restoreDropScroll = captureAncestorScroll(listEl);
  listEl.insertBefore(item, placeholder);
  placeholder.remove();
  restoreDropScroll();

  item.classList.remove("is-dragging");
  item.style.position = "";
  item.style.width = "";
  item.style.left = "";
  item.style.top = "";
  item.style.zIndex = "";
  item.style.margin = "";
  item.style.pointerEvents = "";
  item.style.boxSizing = "";
}

/**
 * Updates the placeholder location based on the physical center of the dragged item,
 * so moving up and down behave symmetrically.
 *
 * @param {HTMLElement} listEl - The questions list.
 * @param {HTMLElement} placeholder - The drop placeholder.
 * @param {number} draggedTop - Top edge of the dragged item.
 * @param {number} draggedHeight - Height of the dragged item.
 */
function updatePlaceholderPosition(listEl, placeholder, draggedTop, draggedHeight) {
  const draggedMidY = draggedTop + draggedHeight / 2;
  const draggedBottom = draggedTop + draggedHeight;

  const otherItems = Array.from(listEl.querySelectorAll(".question-item:not(.is-dragging)"));
  if (otherItems.length === 0) return;

  const firstItem = otherItems[0];
  const lastItem = otherItems[otherItems.length - 1];
  const firstRect = firstItem.getBoundingClientRect();
  const lastRect = lastItem.getBoundingClientRect();

  if (crossedTopBoundary(draggedMidY, draggedTop, firstRect)) {
    movePlaceholderBefore(listEl, placeholder, firstItem);
    return;
  }

  if (crossedBottomBoundary(draggedMidY, draggedBottom, lastRect)) {
    appendPlaceholder(listEl, placeholder);
    return;
  }

  const placed = placeBetweenItems(otherItems, listEl, placeholder, draggedMidY);
  if (!placed) appendPlaceholder(listEl, placeholder);
}

/**
 * Computes how fast to scroll for a pointer near the top or bottom edge of a container.
 *
 * @param {number} clientY - Vertical pointer position.
 * @param {DOMRect} bounds - Bounds of the scrolling container.
 * @returns {number} Pixels to scroll per frame: positive down, negative up, 0 away from the edges.
 */
function autoScrollSpeedFor(clientY, bounds) {
  if (clientY > bounds.bottom - EDGE_THRESHOLD_PX) {
    const intensity = Math.min(1, (clientY - (bounds.bottom - EDGE_THRESHOLD_PX)) / EDGE_THRESHOLD_PX);
    return Math.max(1, Math.round(MAX_AUTOSCROLL_PX * intensity));
  }
  if (clientY < bounds.top + EDGE_THRESHOLD_PX) {
    const intensity = Math.min(1, (bounds.top + EDGE_THRESHOLD_PX - clientY) / EDGE_THRESHOLD_PX);
    return -Math.max(1, Math.round(MAX_AUTOSCROLL_PX * intensity));
  }
  return 0;
}

/**
 * Creates the controller that scrolls a container while a dragged item is held near its edge.
 *
 * @param {Element|null} scrollContainer - The scrolling container, or null when nothing can scroll.
 * @param {number} startClientY - Pointer position when the drag started.
 * @param {(clientY: number) => void} onScrolled - Called after each scroll step with the last pointer position.
 * @returns {{track: (clientY: number) => void, stop: () => void}} Follows the pointer, and stops the scrolling.
 */
function createAutoScroller(scrollContainer, startClientY, onScrolled) {
  let speed = 0;
  let animationId = null;
  let lastClientY = startClientY;

  const start = () => {
    if (animationId || !scrollContainer) return;
    const step = () => {
      if (speed !== 0 && scrollContainer) {
        scrollContainer.scrollTop += speed;
        onScrolled(lastClientY);
      }
      animationId = requestAnimationFrame(step);
    };
    animationId = requestAnimationFrame(step);
  };

  return {
    track(clientY) {
      lastClientY = clientY;
      if (!scrollContainer) return;
      speed = autoScrollSpeedFor(clientY, scrollContainer.getBoundingClientRect());
      if (speed !== 0) start();
    },
    stop() {
      if (animationId) {
        cancelAnimationFrame(animationId);
        animationId = null;
      }
      speed = 0;
    },
  };
}

/**
 * @typedef {object} DragContext What a drag of one question needs.
 * @property {HTMLElement} handle - The drag handle that was pressed.
 * @property {HTMLElement} listEl - The questions list.
 * @property {string} stageId - The stage that owns the questions.
 * @property {((order: string[]) => void)|undefined} onReordered - Called with the new order after a drop that changed it.
 * @property {{active: boolean}} state - Whether a drag from this handle is running.
 */

/**
 * Drags one question: lifts it, moves a placeholder as the pointer moves, and saves the new order on release.
 *
 * @param {DragContext} ctx - The pressed handle and the list it belongs to.
 * @param {{clientY: number}} e - Pointer position when the drag started.
 * @param {Event} [sourceEvent] - Event to cancel so the page does not scroll or select; defaults to e.
 */
function startQuestionDrag(ctx, e, sourceEvent = /** @type {Event} */ (/** @type {unknown} */ (e))) {
  sourceEvent.preventDefault();
  sourceEvent.stopPropagation();
  const { handle, listEl, stageId, onReordered, state } = ctx;
  if (state.active) return;

  const item = /** @type {HTMLElement | null} */ (handle.closest(".question-item"));
  if (!item) return;
  state.active = true;

  const rect = item.getBoundingClientRect();
  const offsetY = e.clientY - rect.top;
  const initialOrder = questionOrder(listEl);

  const restoreLiftScroll = captureAncestorScroll(listEl);
  const placeholder = createDropPlaceholder(rect);
  listEl.insertBefore(placeholder, item);
  liftItem(item, rect);
  restoreLiftScroll();

  const scrollContainer = listEl.scrollHeight > listEl.clientHeight ? listEl : listEl.closest(".split-pane-right");
  const moveTo = (clientY) => updatePlaceholderPosition(listEl, placeholder, clientY - offsetY, rect.height);
  const scroller = createAutoScroller(scrollContainer, e.clientY, moveTo);

  const onPointerMove = (moveEv) => {
    item.style.top = `${moveEv.clientY - offsetY}px`;
    scroller.track(moveEv.clientY);
    moveTo(moveEv.clientY);
  };

  const onPointerUp = async () => {
    scroller.stop();
    state.active = false;
    listeners.forEach(([type, listener]) => window.removeEventListener(type, listener));
    dropItem(listEl, item, placeholder);

    const newOrder = questionOrder(listEl);
    const hasChanged = newOrder.length === initialOrder.length && newOrder.some((id, idx) => id !== initialOrder[idx]);
    if (!hasChanged) return;
    try {
      await api.reorderQuestions(stageId, newOrder);
      if (onReordered) onReordered(newOrder);
    } catch (err) {
      console.error("Failed to reorder questions:", err);
    }
  };

  const onTouchMove = (moveEv) => {
    if (moveEv.touches.length !== 1) return;
    if (moveEv.cancelable) moveEv.preventDefault();
    onPointerMove(moveEv.touches[0]);
  };

  /** @type {Array<[string, EventListener, AddEventListenerOptions?]>} */
  const listeners = [
    ["pointermove", onPointerMove],
    ["pointerup", onPointerUp],
    ["pointercancel", onPointerUp],
    ["touchmove", onTouchMove, { passive: false }],
    ["touchend", onPointerUp],
    ["touchcancel", onPointerUp],
  ];
  listeners.forEach(([type, listener, options]) => window.addEventListener(type, listener, options));
}

/**
 * Enables smooth pointer-event drag-and-drop reordering of interview questions.
 *
 * @param {HTMLElement} listEl - The questions list container.
 * @param {string} stageId - The stage UUID.
 * @param {(order: string[]) => void} [onReordered] - Callback after question order has changed.
 */
export function enableQuestionReordering(listEl, stageId, onReordered) {
  if (!listEl) return;
  const handles = /** @type {NodeListOf<HTMLElement>} */ (listEl.querySelectorAll(".question-drag-handle"));

  handles.forEach((handle) => {
    const ctx = { handle, listEl, stageId, onReordered, state: { active: false } };

    handle.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 && e.pointerType !== "touch") return;
      startQuestionDrag(ctx, e);
    });

    handle.addEventListener(
      "touchstart",
      (e) => {
        if (e.touches.length !== 1) return;
        startQuestionDrag(ctx, e.touches[0], e);
      },
      { passive: false },
    );
  });
}
