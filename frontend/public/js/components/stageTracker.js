/**
 * @fileoverview Stage tracker for one interview process: renders each stage card with its status, reorder and delete
 *   controls, its question list, and the form that adds a stage.
 */

import { showToast } from "../utils/toast.js";
import { escapeHtml, escapeAttr } from "../utils/sanitize.js";
import { api } from "../api.js";
import { renderQuestionList } from "./questionList.js";
import { icon } from "../icons.js";
import { confirmAction } from "../utils/confirmDialog.js";
import { t } from "../i18n.js";
import { stageName as describeStage, stageDescriptionText, stageTypeLabel } from "../utils/labels.js";

/**
 * Maps stage types to clean CSS class identifiers.
 */
const STAGE_TYPE_CLASSES = new Map([
  ["HR", "HR"],
  ["Technical", "Technical"],
  ["Cultural", "Cultural"],
  ["Offer & Decision", "Offer-Decision"],
]);

function getStageTypeClass(type) {
  return STAGE_TYPE_CLASSES.get(type) || "HR";
}

/**
 * @typedef {object} TrackerContext What the controls of one stage card need.
 * @property {string} jobId - ID of the process that owns the stages.
 * @property {Array<Record<string, any>>} stages - Every stage of the process, in order.
 * @property {(() => void)|undefined} onRefresh - Re-renders the full job modal after a change.
 */

/**
 * Creates a small icon button for a stage action.
 *
 * @param {string} iconName - Name of the icon to show.
 * @param {string} title - Tooltip text.
 * @param {string} label - Accessible name.
 * @returns {HTMLButtonElement} The button, without a click handler.
 */
function createActionButton(iconName, title, label) {
  const button = document.createElement("button");
  button.className = "stage-action-btn";
  button.innerHTML = icon(iconName, 12);
  button.title = title;
  button.setAttribute("aria-label", label);
  return button;
}

/**
 * Creates the select that changes a stage's status.
 *
 * @param {Record<string, any>} stage - The stage.
 * @param {string} name - Display name of the stage, used in the accessible label.
 * @param {TrackerContext} context - The tracker's job, stages, and refresh callback.
 * @returns {HTMLSelectElement} The select, already wired.
 */
function createStatusSelect(stage, name, { onRefresh }) {
  const statusSelect = document.createElement("select");
  statusSelect.className = "stage-status-select";
  statusSelect.setAttribute("aria-label", t("stage.statusLabel", { stage: name }));
  ["pending", "current", "completed", "skipped"].forEach((s) => {
    const opt = document.createElement("option");
    opt.value = s;
    opt.textContent = t(`stageStatus.${s}`);
    opt.selected = stage.status === s;
    statusSelect.appendChild(opt);
  });
  statusSelect.addEventListener("change", async () => {
    try {
      await api.updateStage(stage.id, { status: statusSelect.value });
      if (onRefresh) onRefresh();
    } catch (err) {
      showToast(err.message, "error");
    }
  });
  return statusSelect;
}

/**
 * Creates a button that swaps a stage with its neighbour.
 *
 * @param {number} idx - Position of the stage.
 * @param {-1|1} direction - -1 moves the stage up, 1 moves it down.
 * @param {string} name - Display name of the stage, used in the accessible label.
 * @param {TrackerContext} context - The tracker's job, stages, and refresh callback.
 * @returns {HTMLButtonElement} The button, already wired.
 */
function createMoveButton(idx, direction, name, { jobId, stages, onRefresh }) {
  const up = direction < 0;
  const button = createActionButton(
    up ? "chevronUp" : "chevronDown",
    t(up ? "stage.moveUpTitle" : "stage.moveDownTitle"),
    t(up ? "stage.moveUpLabel" : "stage.moveDownLabel", { stage: name }),
  );
  button.addEventListener("click", async () => {
    try {
      const ids = stages.map((s) => s.id);
      const temp = ids[idx];
      ids[idx] = ids[idx + direction];
      ids[idx + direction] = temp;
      await api.reorderStages(jobId, ids);
      if (onRefresh) onRefresh();
    } catch (err) {
      showToast(err.message, "error");
    }
  });
  return button;
}

/**
 * Creates the button that deletes a stage after the user confirms.
 *
 * @param {Record<string, any>} stage - The stage.
 * @param {string} name - Display name of the stage, used in the confirmation and the accessible label.
 * @param {TrackerContext} context - The tracker's job, stages, and refresh callback.
 * @returns {HTMLButtonElement} The button, already wired.
 */
function createDeleteButton(stage, name, { onRefresh }) {
  const button = createActionButton("close", t("stage.removeTitle"), t("stage.removeLabel", { stage: name }));
  button.addEventListener("click", async () => {
    try {
      const confirmed = await confirmAction({
        title: t("stage.removeConfirmTitle"),
        message: t("stage.deleteMessage", { stage: name }),
        confirmLabel: t("stage.removeConfirm"),
        danger: true,
      });
      if (!confirmed) return;
      await api.deleteStage(stage.id);
      if (onRefresh) onRefresh();
    } catch (err) {
      showToast(err.message, "error");
    }
  });
  return button;
}

/**
 * Creates the header of a stage card: its number, type, title, and controls.
 *
 * @param {Record<string, any>} stage - The stage.
 * @param {number} idx - Position of the stage.
 * @param {TrackerContext} context - The tracker's job, stages, and refresh callback.
 * @returns {HTMLElement} The header element.
 */
function createStageHeader(stage, idx, context) {
  const header = document.createElement("div");
  header.className = "stage-header";

  const headerLeft = document.createElement("div");
  headerLeft.className = "stage-header-left";
  headerLeft.innerHTML = `
      <div class="stage-index-badge">${idx + 1}</div>
      <span class="stage-type-badge ${escapeAttr(getStageTypeClass(stage.stage_type))}">${escapeHtml(stageTypeLabel(stage.stage_type))}</span>
      <div class="stage-title">${escapeHtml(describeStage(stage))}</div>
    `;

  const headerRight = document.createElement("div");
  headerRight.className = "stage-header-right";
  const name = describeStage(stage);
  if (idx > 0) headerRight.appendChild(createMoveButton(idx, -1, name, context));
  if (idx < context.stages.length - 1) headerRight.appendChild(createMoveButton(idx, 1, name, context));
  headerRight.appendChild(createStatusSelect(stage, name, context));
  headerRight.appendChild(createDeleteButton(stage, name, context));

  header.appendChild(headerLeft);
  header.appendChild(headerRight);
  return header;
}

/**
 * Creates the body of a stage card: its description and question list.
 *
 * @param {Record<string, any>} stage - The stage.
 * @param {(() => void)|undefined} onRefresh - Re-renders the full job modal after a change.
 * @returns {HTMLElement} The body element.
 */
function createStageBody(stage, onRefresh) {
  const body = document.createElement("div");
  body.className = "stage-body";

  if (stage.description) {
    const descEl = document.createElement("div");
    descEl.className = "stage-description";
    descEl.textContent = stageDescriptionText(stage.description);
    body.appendChild(descEl);
  }

  body.appendChild(renderQuestionList(stage.id, stage.questions || [], onRefresh));
  return body;
}

/**
 * Creates the box with the button that opens the add-stage form.
 *
 * @param {string} jobId - ID of the process that receives the stage.
 * @param {(() => void)|undefined} onRefresh - Re-renders the full job modal after a change.
 * @returns {HTMLElement} The box element.
 */
function createAddStageBox(jobId, onRefresh) {
  const addStageBox = document.createElement("div");
  addStageBox.className = "add-stage-box";
  addStageBox.innerHTML = `
    <button type="button" class="btn-new-stage inline-icon-text">${icon("plus", 12)} ${escapeHtml(t("stage.addInterviewStage"))}</button>
  `;

  addStageBox.querySelector(".btn-new-stage").addEventListener("click", () => {
    renderInlineStageForm(addStageBox, jobId, onRefresh);
  });
  return addStageBox;
}

/**
 * Renders the stage tracker component.
 *
 * @param {string} jobId - The current job process ID.
 * @param {Array<Record<string, any>>} stages - Array of stages with questions.
 * @param {(() => void)|undefined} onRefresh - Callback to re-render the full job modal.
 * @returns {HTMLElement} The rendered stages container.
 */
export function renderStageTracker(jobId, stages = [], onRefresh) {
  const container = document.createElement("div");
  container.className = "stages-container";

  if (stages.length === 0) {
    const emptyBox = document.createElement("div");
    emptyBox.className = "empty-state";
    emptyBox.style.padding = "30px 20px";
    emptyBox.innerHTML = `
      <p style="color: var(--text-secondary); margin-bottom: 12px;">${escapeHtml(t("stage.noneConfigured"))}</p>
    `;
    container.appendChild(emptyBox);
  }

  const context = { jobId, stages, onRefresh };
  stages.forEach((stage, idx) => {
    const card = document.createElement("div");
    const statusClass = ["pending", "current", "completed", "skipped"].includes(stage.status)
      ? stage.status
      : "pending";
    card.className = `stage-card is-${statusClass}`;
    card.appendChild(createStageHeader(stage, idx, context));
    card.appendChild(createStageBody(stage, onRefresh));
    container.appendChild(card);
  });

  container.appendChild(createAddStageBox(jobId, onRefresh));
  return container;
}

/**
 * Renders an inline form to add a new stage.
 *
 * @param {HTMLElement} containerEl - Element whose content is replaced by the form.
 * @param {string} jobId - ID of the process the new stage belongs to.
 * @param {(() => void)|undefined} onRefresh - Called after a stage is created or the form is cancelled.
 */
function renderInlineStageForm(containerEl, jobId, onRefresh) {
  containerEl.innerHTML = `
    <form class="inline-stage-form" style="width: 100%; display: flex; flex-direction: column; gap: 10px;">
      <div style="display: flex; gap: 10px; flex-wrap: wrap;">
        <select class="stage-type-input" style="background: var(--bg-surface); border: 1px solid var(--border-medium); border-radius: var(--radius-sm); padding: 6px 10px; color: var(--text-primary);">
          <option value="HR">${escapeHtml(t("stageType.option.hr"))}</option>
          <option value="Technical" selected>${escapeHtml(t("stageType.option.technical"))}</option>
          <option value="Cultural">${escapeHtml(t("stageType.option.cultural"))}</option>
          <option value="Offer &amp; Decision">${escapeHtml(t("stageType.option.offerDecision"))}</option>
        </select>
        <input type="text" class="stage-title-input" placeholder="${escapeAttr(t("stage.titlePlaceholder"))}" style="flex: 1; background: var(--bg-surface); border: 1px solid var(--border-medium); border-radius: var(--radius-sm); padding: 6px 12px; color: var(--text-primary);" required />
      </div>
      <input type="text" class="stage-desc-input" placeholder="${escapeAttr(t("stage.focusPlaceholder"))}" style="background: var(--bg-surface); border: 1px solid var(--border-medium); border-radius: var(--radius-sm); padding: 6px 12px; color: var(--text-primary);" />
      <div style="display: flex; gap: 8px; justify-content: flex-end;">
        <button type="button" class="btn-cancel-stage btn-secondary" style="padding: 4px 12px; font-size: 12px;">${escapeHtml(t("common.cancel"))}</button>
        <button type="submit" class="btn-primary" style="padding: 4px 14px; font-size: 12px;">${escapeHtml(t("stage.save"))}</button>
      </div>
    </form>
  `;

  const form = /** @type {HTMLFormElement} */ (containerEl.querySelector(".inline-stage-form"));
  const field = (selector) => /** @type {HTMLInputElement} */ (form.querySelector(selector));
  const cancelBtn = containerEl.querySelector(".btn-cancel-stage");

  cancelBtn.addEventListener("click", () => {
    if (onRefresh) onRefresh();
  });

  form.addEventListener("submit", async (e) => {
    try {
      e.preventDefault();
      const type = field(".stage-type-input").value;
      const title = field(".stage-title-input").value.trim();
      const desc = field(".stage-desc-input").value.trim();
      if (!title) {
        field(".stage-title-input").focus();
        return;
      }

      await api.createStage({
        job_id: jobId,
        stage_type: type,
        custom_title: title,
        description: desc,
        status: "pending",
      });

      if (onRefresh) onRefresh();
    } catch (err) {
      showToast(err.message, "error");
    }
  });
}
