/**
 * @fileoverview Job board: renders one card per process with inline editing, deletion, hold-to-drag and keyboard
 *   reordering, and opens the detail modal.
 */

import { showToast } from "../utils/toast.js";
import { api } from "../api.js";
import { renderCompanyAvatar } from "../avatar.js";
import { openDetailModal } from "./detailModal.js";
import { icon } from "../icons.js";
import { makeInlineEditable, parseSalaryInput } from "../inlineEdit.js";
import { escapeHtml, escapeAttr } from "../utils/sanitize.js";
import { formatSalary } from "../utils/salary.js";
import { confirmAction } from "../utils/confirmDialog.js";
import { getLocale, t } from "../i18n.js";
import {
  arrangementLabel,
  companyText,
  editableCompanyName,
  employmentTypeLabel,
  isUndisclosedCompany,
  stageTitleLabel,
  stageTypeLabel,
  statusLabel,
} from "../utils/labels.js";

/** @typedef {Record<string, any>} Job A process as returned by the jobs API. */
/**
 * @typedef {object} TextEditorOptions
 * @property {string} placeholder - Hint shown while the field is empty.
 * @property {string} field - Job field that receives the saved text.
 * @property {boolean} [required] - Whether an empty value is refused.
 * @property {string} [fallback] - Value saved when the user clears the field.
 * @property {number} [maxLength] - Character limit of the editor.
 */
/** @typedef {((options?: {restoreScrollY?: number}) => unknown)|null|undefined} RefreshCallback Reloads the board; restoreScrollY keeps the page scroll position. */

const CARD_TECHNOLOGY_PREVIEW_LIMIT = 4;
const EMPTY_STATUSES = new Set(["waiting", "ongoing", "accepted", "rejected"]);

/**
 * Formats the salary label used on preview cards.
 *
 * @param {string} type - Salary range type from the backend.
 * @param {number|null} min - Optional lower salary bound.
 * @param {number|null} max - Optional upper salary bound.
 * @param {string} [currency='EUR'] - ISO currency code.
 * @returns {string} Formatted salary label.
 */
export const formatSalaryShort = formatSalary;

/**
 * Renders the stage summary displayed in a card footer.
 *
 * @param {Job} job - The process shown on the card.
 * @returns {{text: string, markup: string}} The plain text, used as the tooltip, and the markup that shows it with an
 *   icon.
 */
function getStageIndicator(job) {
  if (job.current_stage_title) {
    // The title is the stored stage type when the stage has no custom title.
    const title = job.current_stage_title_is_type
      ? stageTypeLabel(job.current_stage_title)
      : stageTitleLabel(job.current_stage_title);
    const text = t("card.currentStep", { index: job.current_stage_index, total: job.total_stages_count, title });
    return {
      text,
      markup: `<span class="inline-icon-text">${icon("pin", 12)} <span class="card-stage-text">${escapeHtml(text)}</span></span>`,
    };
  }
  if (job.total_stages_count > 0) {
    const text = t("card.stageCount", { count: job.total_stages_count });
    return { text, markup: `<span class="inline-icon-text">${icon("target", 12)} ${escapeHtml(text)}</span>` };
  }
  const text = t("card.noStages");
  return { text, markup: `<span>${escapeHtml(text)}</span>` };
}

/**
 * Renders the company label displayed in a job card.
 *
 * @param {string} companyName - Company name as stored.
 * @returns {string} The company name, or the translated "unknown" label with an icon.
 */
function renderCardCompany(companyName) {
  return isUndisclosedCompany(companyName)
    ? `<span class="inline-icon-text">${icon("building", 13)} ${escapeHtml(t("company.unknown"))}</span>`
    : escapeHtml(companyName);
}

/**
 * Returns the unformatted salary value retained for inline editing.
 *
 * @param {Job} job - The process shown on the card.
 * @returns {string|number} The "min - max" range, the single bound, or the undisclosed label.
 */
function getCardSalaryRawValue(job) {
  if (job.salary_min && job.salary_max) return `${job.salary_min} - ${job.salary_max}`;
  return job.salary_max || job.salary_min || t("salary.undisclosed");
}

/**
 * Renders the referral status tag for a job card.
 *
 * @param {Job} job - The process shown on the card.
 * @returns {string} Markup of the toggle button.
 */
function renderReferralTag(job) {
  const stateClass = job.is_referral ? "is-referral" : "not-referral";
  const label = t(job.is_referral ? "referral.yes" : "referral.none");
  const action = t(job.is_referral ? "referral.remove" : "referral.mark");
  return `<button type="button" class="referral-tag ${stateClass} editable-card-referral inline-icon-text" data-id="${escapeAttr(job.id)}" aria-pressed="${Boolean(job.is_referral)}" aria-label="${escapeAttr(t("referral.toggleLabel", { label, action }))}" title="${escapeAttr(action)}">${icon("userCheck", 11)} ${escapeHtml(label)}</button>`;
}

/**
 * Renders a job's employment type on its card.
 *
 * @param {string|undefined} employmentType - Employment type stored on the process.
 * @returns {string} The tag markup, or an empty string when the type is not known.
 */
function renderEmploymentTypeTag(employmentType) {
  const label = employmentTypeLabel(employmentType);
  return label ? `<span class="employment-type-tag">${escapeHtml(label)}</span>` : "";
}

/**
 * Renders a concise known work arrangement on a job card.
 *
 * @param {string|undefined} arrangement - Work arrangement stored on the process.
 * @returns {string} The tag markup, or an empty string when the arrangement is not known.
 */
function renderWorkArrangementTag(arrangement) {
  const label = arrangementLabel(arrangement);
  return label ? `<span class="work-arrangement-tag">${escapeHtml(label)}</span>` : "";
}

/**
 * Returns role highlights without details already shown elsewhere on the card.
 *
 * @param {Job} job - The process shown on the card.
 * @returns {string[]} The keyword note split into parts that are not the company, recruiter, arrangement, or pay.
 */
function getCardRoleHighlights(job) {
  const excludedValues = [job.company_name, job.recruiter_name, job.recruiter_agency]
    .filter(Boolean)
    .map((value) => value.trim().toLowerCase());
  return (job.keyword_note || "")
    .split(/[•|]/)
    .map((part) => part.trim())
    .filter((part) => {
      if (!part) return false;
      const normalized = part.toLowerCase();
      if (excludedValues.some((value) => normalized.includes(value))) return false;
      if (/\b(?:referral|remote|hybrid|on[- ]site|permanent|b2b)\b/i.test(part)) return false;
      if (/[€$£]\s?\d|\b(?:EUR|USD|GBP)\s?\d|\d\s?(?:k|000)\b/i.test(part)) return false;
      return true;
    });
}

/**
 * Renders the role highlights in the card's consistent summary slot.
 *
 * @param {Job} job - The process shown on the card.
 * @returns {string} Markup of the highlights, or an empty string when there are none.
 */
function renderCardRoleHighlights(job) {
  const highlights = getCardRoleHighlights(job);
  if (!highlights.length) return "";
  return `<div class="card-summary"><div class="card-summary-label">${escapeHtml(t("card.roleHighlights"))}</div><div class="keyword-note editable-card-keyword" data-raw-value="${escapeAttr(job.keyword_note || "")}" title="${escapeAttr(t("card.roleHighlights"))}">${escapeHtml(highlights.join(" • "))}</div></div>`;
}

function renderCardTechnologyStack(job) {
  const technologies = job.technologies || [];
  if (!technologies.length) return "";
  const visibleTechnologies = technologies.slice(0, CARD_TECHNOLOGY_PREVIEW_LIMIT);
  const remainingCount = technologies.length - visibleTechnologies.length;
  const contents = `${visibleTechnologies
    .map((technology) => {
      const alias = technology.aliases?.find((item) => item.trim() && item.trim().length < technology.name.length);
      const label = alias || technology.name;
      const title = alias ? ` title="${escapeAttr(technology.name)}"` : "";
      return `<span class="card-technology-chip"${title}>${escapeHtml(label)}</span>`;
    })
    .join(
      "",
    )}${remainingCount ? `<span class="card-technology-more" title="${escapeAttr(t("card.techMoreTitle"))}">${escapeHtml(t("card.techMore", { count: remainingCount }))}</span>` : ""}`;
  const previewLabel = remainingCount
    ? t("card.techPreviewLabel", { shown: visibleTechnologies.length, count: remainingCount })
    : t("card.techStackLabel", { count: technologies.length });
  return `<div class="card-tech-stack" role="group" aria-label="${escapeAttr(previewLabel)}"><div class="card-summary-label">${escapeHtml(t("card.techStack"))} <span class="card-tech-count">${technologies.length}</span></div><div class="card-technology-list">${contents}</div></div>`;
}

/**
 * Formats date-only fields without shifting them across time zones.
 *
 * @param {string|number|null|undefined} value - A YYYY-MM-DD date or a Unix timestamp in seconds.
 * @returns {string} Day and abbreviated month in the selected language, or an empty string when the value is missing or
 *   invalid.
 */
function formatCardDate(value) {
  if (!value) return "";
  const date = /^\d{4}-\d{2}-\d{2}$/.test(String(value))
    ? new Date(`${value}T12:00:00`)
    : new Date(Number(value) * 1000);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat(getLocale(), { day: "numeric", month: "short" }).format(date);
}

/**
 * Renders the creation and optional application/contact dates on a job card.
 *
 * @param {Job} job - The process shown on the card.
 * @returns {string} Markup of the dates row.
 */
function renderCardProcessDates(job) {
  const addedDate = formatCardDate(job.created_at);
  const cvSentDate = formatCardDate(job.application_sent_date);
  const dates =
    addedDate && cvSentDate && addedDate === cvSentDate
      ? [
          [t("card.dateAddedAndCvSent"), addedDate],
          [t("card.dateRecruiter"), formatCardDate(job.recruiter_first_contact_date)],
        ]
      : [
          [t("card.dateAdded"), addedDate],
          [t("card.dateCvSent"), cvSentDate],
          [t("card.dateRecruiter"), formatCardDate(job.recruiter_first_contact_date)],
        ];
  const availableDates = dates.filter(([, date]) => date);
  return `<div class="card-process-dates" aria-label="${escapeAttr(t("card.processDates"))}">${availableDates.map(([label, date]) => `<span><strong>${escapeHtml(label)}</strong> ${escapeHtml(date)}</span>`).join("")}</div>`;
}

/**
 * Creates and fills the static markup for one job card.
 *
 * @param {Job} job - The process shown on the card.
 * @param {string} sortMode - "manual" shows the drag handle; any other value is a recent ordering.
 * @returns {HTMLElement} The card, not yet attached to the grid.
 */
function createCardElement(job, sortMode) {
  const card = document.createElement("div");
  card.className = "process-card";
  card.style.touchAction = "pan-y";
  card.setAttribute("data-id", job.id);
  card.addEventListener("mousemove", (event) => updateCardGlow(card, event));
  const avatarHtml = renderCompanyAvatar(job.company_name, job.avatar_seed, 64, job.company_domain, job.id);
  const stageIndicator = getStageIndicator(job);
  const inactivityNote = job.automatic_rejection_reason
    ? `<div class="card-automatic-rejection" role="note">${escapeHtml(t("demo.automaticRejection"))}</div>`
    : "";
  const salaryText = formatSalaryShort(job.salary_type, job.salary_min, job.salary_max, job.salary_currency);
  const companyClass = isUndisclosedCompany(job.company_name) ? "is-unknown" : "";
  const processLabel = describeProcess(job);
  const salaryClass = job.salary_type === "unknown" ? "undisclosed" : "";
  const dragHandle =
    sortMode === "manual"
      ? `<button class="btn-card-drag" type="button" aria-label="${escapeAttr(t("card.reorder", { process: processLabel }))}" aria-keyshortcuts="ArrowUp ArrowDown" title="${escapeAttr(t("card.reorderHint"))}">${icon("gripLines", 15)}</button>`
      : "";
  card.innerHTML = `<div class="card-content"><div class="card-header"><div class="card-avatar">${avatarHtml}</div><div class="card-title-group">
    <div class="card-company editable-card-company ${companyClass}" data-raw-value="${escapeAttr(editableCompanyName(job.company_name))}">${renderCardCompany(job.company_name)}</div>
    <h3 class="card-position editable-card-position" data-raw-value="${escapeAttr(job.position_title)}">${escapeHtml(job.position_title)}</h3>
  </div><div class="card-header-actions"><span class="status-pill ${escapeAttr(job.status)}">${escapeHtml(statusLabel(job.status))}</span>
    <button class="btn-card-delete" type="button" aria-label="${escapeAttr(t("card.deleteLabel", { process: processLabel }))}" title="${escapeAttr(t("card.deleteTitle"))}" data-id="${escapeAttr(job.id)}">${icon("trash", 15)}</button></div></div>
  <div class="card-body"><span class="salary-tag editable-card-salary ${salaryClass}" data-raw-value="${escapeAttr(getCardSalaryRawValue(job))}">${escapeHtml(salaryText)}</span>
    ${renderReferralTag(job)}${renderEmploymentTypeTag(job.employment_type)}${renderWorkArrangementTag(job.work_arrangement)}</div>
  ${renderCardRoleHighlights(job)}
  ${renderCardProcessDates(job)}
  ${inactivityNote}
  ${renderCardTechnologyStack(job)}</div>
  <div class="card-footer">
    <div class="card-stage-indicator"><span class="card-stage-summary" title="${escapeAttr(stageIndicator.text)}">${stageIndicator.markup}</span>
      <div class="card-footer-actions">${dragHandle}<button class="btn-card-open-details" type="button" aria-label="${escapeAttr(t("card.openDetailsLabel", { process: processLabel }))}" title="${escapeAttr(t("card.openDetails"))}">${icon("arrowUpRight", 14)}</button></div></div></div>`;
  setWideLogoFrame(card);
  return card;
}

/**
 * Expands landscape logos while preserving the square frame for compact marks.
 *
 * @param {HTMLElement} card - The process card element.
 */
function setWideLogoFrame(card) {
  const logo = /** @type {HTMLImageElement|null} */ (card.querySelector(".company-logo-img"));
  if (!logo) return;

  const applyFrame = () => {
    const isWide = logo.naturalHeight > 0 && logo.naturalWidth / logo.naturalHeight > 1.2;
    card.querySelector(".card-avatar")?.classList.toggle("card-avatar-wide-logo", isWide);
    card.querySelector(".card-header")?.classList.toggle("has-wide-logo", isWide);
  };

  // Trimming a logo's margin reloads it, which can change its proportions.
  logo.addEventListener("load", applyFrame);
  if (logo.complete) applyFrame();
}

/**
 * Creates the action card used to start a new selection process.
 *
 * @returns {HTMLButtonElement} The button that starts a new process.
 */
function createQuickAddCard() {
  const addCard = document.createElement("button");
  addCard.className = "quick-add-card";
  addCard.type = "button";
  addCard.setAttribute("aria-label", t("card.quickAddLabel"));
  addCard.innerHTML = `
    <div class="quick-add-icon">${icon("plus", 22)}</div>
    <div class="quick-add-title">${escapeHtml(t("card.quickAddTitle"))}</div>
    <div class="quick-add-subtitle">${escapeHtml(t("card.quickAddSubtitle"))}</div>
  `;
  addCard.addEventListener("click", () => {
    /** @type {HTMLElement | null} */ (document.querySelector("#btn-new-process"))?.click();
  });
  return addCard;
}

/**
 * Updates the CSS mouse position for the card's glow effect.
 *
 * @param {HTMLElement} card - The process card element.
 * @param {MouseEvent} event - The pointer movement over the card.
 */
function updateCardGlow(card, event) {
  const rect = card.getBoundingClientRect();
  card.style.setProperty("--mouse-x", `${event.clientX - rect.left}px`);
  card.style.setProperty("--mouse-y", `${event.clientY - rect.top}px`);
}

/**
 * Registers inline editors for a card's editable job fields.
 *
 * @param {HTMLElement} card - The process card element.
 * @param {Job} job - The process shown on the card.
 * @param {RefreshCallback} onGlobalRefresh - Reloads the board after a change.
 */
function bindCardInlineEditors(card, job, onGlobalRefresh) {
  /** @type {Array<[string, TextEditorOptions]>} */
  const editors = [
    [".editable-card-company", { placeholder: t("form.companyName"), field: "company_name", fallback: "Unknown" }],
    [".editable-card-position", { placeholder: t("form.positionTitle"), field: "position_title", required: true }],
  ];
  editors.forEach(([selector, options]) => {
    const element = /** @type {HTMLElement|null} */ (card.querySelector(selector));
    if (element) bindTextEditor(element, job, options, onGlobalRefresh);
  });
  const salary = /** @type {HTMLElement|null} */ (card.querySelector(".editable-card-salary"));
  if (salary)
    makeInlineEditable(salary, {
      placeholder: t("card.salaryRange"),
      onSave: async (value) => {
        await api.updateJob(job.id, parseSalaryInput(value));
        onGlobalRefresh?.();
      },
    });
  const keyword = /** @type {HTMLElement|null} */ (card.querySelector(".editable-card-keyword"));
  if (keyword)
    bindTextEditor(
      keyword,
      job,
      { placeholder: t("card.roleHighlightsPlaceholder"), field: "keyword_note", maxLength: 100 },
      onGlobalRefresh,
    );
  bindCardReferralToggle(card.querySelector(".editable-card-referral"), job, onGlobalRefresh);
}

/**
 * Binds a simple text editor to a single job field.
 *
 * @param {HTMLElement} element - The element made editable.
 * @param {Job} job - The process shown on the card.
 * @param {TextEditorOptions} options - Editor settings.
 * @param {RefreshCallback} onGlobalRefresh - Reloads the board after a change.
 */
function bindTextEditor(element, job, options, onGlobalRefresh) {
  makeInlineEditable(element, {
    placeholder: options.placeholder,
    maxLength: options.maxLength,
    onSave: async (value) => {
      if (options.required && !value) return;
      const nextValue = value || options.fallback || value;
      await api.updateJob(job.id, { [options.field]: nextValue });
      onGlobalRefresh?.();
    },
  });
}

/**
 * Binds the referral status toggle to its card badge.
 *
 * @param {HTMLButtonElement|null} element - The referral toggle; nothing is bound when it is missing.
 * @param {Job} job - The process shown on the card.
 * @param {RefreshCallback} onGlobalRefresh - Reloads the board after a change.
 */
function bindCardReferralToggle(element, job, onGlobalRefresh) {
  if (!element) return;
  element.addEventListener("click", async (event) => {
    event.preventDefault();
    event.stopPropagation();
    if (element.disabled) return;
    element.disabled = true;
    try {
      const nextValue = !job.is_referral;
      await api.updateJob(job.id, { is_referral: nextValue });
      if (typeof window !== "undefined" && typeof window.showToast === "function") {
        window.showToast(t(nextValue ? "referral.marked" : "referral.unmarked"), "success", 1200);
      }
      await onGlobalRefresh?.();
      const updatedButton = [
        .../** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll(".editable-card-referral")),
      ].find((button) => button.dataset.id === String(job.id));
      (updatedButton || /** @type {HTMLElement | null} */ (document.querySelector("#process-filter-trigger")))?.focus();
    } catch (error) {
      showToast(error.message, "error");
    } finally {
      if (element.isConnected) element.disabled = false;
    }
  });
}

/**
 * Binds deletion to a card's delete button.
 *
 * @param {HTMLElement} card - The process card element.
 * @param {Job} job - The process shown on the card.
 * @param {RefreshCallback} onGlobalRefresh - Reloads the board after a change.
 */
function bindCardDeletion(card, job, onGlobalRefresh) {
  card.querySelector(".btn-card-delete").addEventListener("click", async (event) => {
    try {
      event.stopPropagation();
      const confirmed = await confirmAction({
        title: t("process.deleteTitle"),
        message: t("process.deleteMessage", { company: companyText(job.company_name), position: job.position_title }),
        confirmLabel: t("process.deleteConfirm"),
        danger: true,
      });
      if (!confirmed) return;
      const cardsBeforeDelete = /** @type {HTMLElement[]} */ ([
        ...(card.parentElement?.querySelectorAll(".process-card") || []),
      ]);
      const currentIndex = cardsBeforeDelete.indexOf(card);
      const adjacentCardId =
        cardsBeforeDelete[currentIndex + 1]?.dataset.id || cardsBeforeDelete[currentIndex - 1]?.dataset.id;
      await api.deleteJob(job.id);
      await onGlobalRefresh?.();
      const adjacentCard = [
        .../** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll(".process-card")),
      ].find((item) => item.dataset.id === adjacentCardId);
      const focusTarget = /** @type {HTMLElement | null | undefined} */ (
        adjacentCard?.querySelector(".btn-card-open-details") ||
          document.querySelector("#cards-grid .btn-create-first-process, #cards-grid .btn-reset-process-view")
      );
      focusTarget?.focus();
    } catch (error) {
      showToast(error.message, "error");
    }
  });
}

/**
 * Opens a job detail modal unless the user is currently dragging the card.
 *
 * @param {Job} job - The process shown on the card.
 * @param {HTMLElement|null} modalEl - The detail modal element; the page's own modal is used when missing.
 * @param {HTMLElement|null} backdropEl - The modal backdrop element; the page's own backdrop is used when missing.
 * @param {RefreshCallback} onGlobalRefresh - Reloads the board after a change.
 * @param {() => boolean} isDragActive - Tells whether a drag, or the click that ends one, is in progress.
 */
async function openCardDetails(job, modalEl, backdropEl, onGlobalRefresh, isDragActive) {
  if (isDragActive()) return;
  const targetModal = modalEl || document.querySelector("#detail-modal");
  const targetBackdrop = backdropEl || document.querySelector("#modal-backdrop");
  await openDetailModal(targetModal, targetBackdrop, job.id, onGlobalRefresh);
}

/**
 * Returns whether a card click originated from a nested control.
 *
 * @param {Element} target - Element that received the click.
 * @returns {boolean} True when a button, link, or text field contains the target.
 */
function isNestedControl(target) {
  return Boolean(target.closest("button, a, input, textarea"));
}

/**
 * Binds card click and double-click behavior for opening details.
 *
 * @param {HTMLElement} card - The process card element.
 * @param {Job} job - The process shown on the card.
 * @param {HTMLElement|null} modalEl - The detail modal element; the page's own modal is used when missing.
 * @param {HTMLElement|null} backdropEl - The modal backdrop element; the page's own backdrop is used when missing.
 * @param {RefreshCallback} onGlobalRefresh - Reloads the board after a change.
 * @param {() => boolean} isDragActive - Tells whether a drag, or the click that ends one, is in progress.
 */
function bindCardNavigation(card, job, modalEl, backdropEl, onGlobalRefresh, isDragActive) {
  const detailClickDelayMs = 500;
  let cardClickTimer = null;
  const openDetails = () => openCardDetails(job, modalEl, backdropEl, onGlobalRefresh, isDragActive);
  card.querySelector(".btn-card-open-details")?.addEventListener("click", openDetails);
  card.addEventListener("click", (event) => {
    const target = /** @type {Element} */ (event.target);
    if (isDragActive() || isNestedControl(target)) return;
    if (target.closest(".editable-text") && event.pointerType !== "touch") {
      if (cardClickTimer) clearTimeout(cardClickTimer);
      cardClickTimer = setTimeout(() => {
        cardClickTimer = null;
        openDetails();
      }, detailClickDelayMs);
      return;
    }
    openDetails();
  });
  card.addEventListener(
    "dblclick",
    () => {
      if (!cardClickTimer) return;
      clearTimeout(cardClickTimer);
      cardClickTimer = null;
    },
    true,
  );
}

function renderEmptyState(containerEl, context) {
  const hasProcesses = (context.totalCount ?? 0) > 0;
  const hasCustomView = Boolean(context.hasCustomView) && hasProcesses;
  const statusCopy = EMPTY_STATUSES.has(context.filter)
    ? { title: t(`empty.${context.filter}.title`), description: t(`empty.${context.filter}.description`) }
    : null;
  const statusTabIsEmpty = Boolean(statusCopy && context.statusCount === 0 && hasProcesses);
  const copy = resolveEmptyStateCopy(hasProcesses, hasCustomView, statusTabIsEmpty, statusCopy);
  const empty = document.createElement("div");
  empty.className = "empty-state";
  empty.innerHTML = `
    <div class="empty-icon">${icon("briefcase", 36)}</div>
    <h3 style="margin-bottom: 8px;">${escapeHtml(copy.title)}</h3>
    <p style="color: var(--text-secondary); max-width: 400px; margin: 0 auto 16px;">${escapeHtml(copy.description)}</p>
    ${
      hasCustomView
        ? `<button class="btn-secondary btn-reset-process-view" type="button">${escapeHtml(t("empty.resetView"))}</button>`
        : `<button class="btn-primary btn-create-first-process" type="button">
          <span class="inline-icon-text">${icon("plus", 14)} ${escapeHtml(t(hasProcesses ? "newProcess.submit" : "empty.createFirst"))}</span>
        </button>`
    }
  `;
  empty.querySelector(".btn-create-first-process")?.addEventListener("click", () => {
    document.getElementById("btn-new-process")?.click();
  });
  empty.querySelector(".btn-reset-process-view")?.addEventListener("click", () => context.onResetView?.());
  containerEl.appendChild(empty);
}

function resolveEmptyStateCopy(hasProcesses, hasCustomView, statusTabIsEmpty, statusCopy) {
  if (hasCustomView) {
    return { title: t("empty.customView.title"), description: t("empty.customView.description") };
  }
  if (statusTabIsEmpty) return statusCopy;
  if (hasProcesses) {
    return { title: t("empty.noMatch.title"), description: t("empty.noMatch.description") };
  }
  return { title: t("empty.none.title"), description: t("empty.none.description") };
}

/**
 * Renders all job selection cards into the grid container.
 *
 * @param {HTMLElement} containerEl - The DOM container for the grid.
 * @param {Array} jobs - Array of job summary records.
 * @param {HTMLElement} modalEl - The modal container element.
 * @param {HTMLElement} backdropEl - The modal backdrop element.
 * @param {RefreshCallback} [onGlobalRefresh] - Global refresh callback.
 * @param {string} [sortMode='manual'] - Recent ordering or the user's saved manual order.
 * @param {{filter?: string, totalCount?: number, statusCount?: number, hasCustomView?: boolean, groupByStatus?: boolean, onResetView?: () => void}} [emptyStateContext] - Counts, grouping, and active tab for an empty grid.
 */
export function renderCardGrid(
  containerEl,
  jobs = [],
  modalEl = null,
  backdropEl = null,
  onGlobalRefresh = null,
  sortMode = "manual",
  emptyStateContext = {},
) {
  containerEl.innerHTML = "";

  if (jobs.length === 0) {
    renderEmptyState(containerEl, emptyStateContext);
    return;
  }

  const groupedJobs = emptyStateContext.groupByStatus
    ? ["accepted", "ongoing", "waiting", "rejected"].flatMap((status) => {
        const statusJobs = jobs.filter((job) => job.status === status);
        return statusJobs.length ? [{ status, jobs: statusJobs }] : [];
      })
    : [{ status: "", jobs }];

  // 1. Render selection cards, optionally grouped by status.
  groupedJobs.forEach(({ status, jobs: statusJobs }) => {
    if (status) {
      const heading = document.createElement("h2");
      heading.className = `process-status-group-heading status-${status}`;
      heading.dataset.status = status;
      const label = document.createElement("span");
      label.textContent = statusLabel(status);
      const count = document.createElement("span");
      count.className = "process-status-group-count";
      count.textContent = String(statusJobs.length);
      count.setAttribute("aria-label", t("card.processCount", { count: statusJobs.length }));
      heading.append(label, count);
      containerEl.appendChild(heading);
    }
    statusJobs.forEach((job) => {
      const card = createCardElement(job, sortMode);
      bindCardInlineEditors(card, job, onGlobalRefresh);
      bindCardDeletion(card, job, onGlobalRefresh);
      const isDragActive =
        sortMode === "manual"
          ? enableHoldToDrag(card, containerEl, (newOrder, { scrollY: restoreScrollY = window.scrollY } = {}) => {
              // The refresh rebuilds the grid; browsers without scroll anchoring
              // (WebKit, so every iOS browser) would otherwise jump to the top.
              return Promise.resolve(api.reorderJobs(newOrder))
                .then(async () => {
                  await onGlobalRefresh?.({ restoreScrollY });
                  announceCardReorder(job, newOrder);
                })
                .catch(() => showToast(t("card.reorderFailed"), "error"));
            })
          : () => false;
      bindCardNavigation(card, job, modalEl, backdropEl, onGlobalRefresh, isDragActive);
      containerEl.appendChild(card);
    });
    if (status) containerEl.appendChild(createQuickAddCard());
  });

  if (!emptyStateContext.groupByStatus) containerEl.appendChild(createQuickAddCard());
}

/**
 * Announces a saved card position change to assistive technology.
 *
 * @param {Job} job - The process shown on the card.
 * @param {string[]} newOrder - Job IDs in their new order.
 */
function announceCardReorder(job, newOrder) {
  const announcer = document.querySelector("#card-reorder-announcer");
  const position = newOrder.indexOf(String(job.id));
  if (!announcer || position < 0) return;
  announcer.textContent = t("card.moved", {
    process: describeProcess(job),
    position: position + 1,
    total: newOrder.length,
  });
}

/**
 * Names a process for assistive technology, e.g. "Engineer at Acme".
 *
 * @param {Job} job - The process shown on the card.
 * @returns {string} The position title and company in one phrase.
 */
function describeProcess(job) {
  const company = isUndisclosedCompany(job.company_name) ? t("company.undisclosed") : job.company_name;
  return t("card.processAt", { position: job.position_title, company });
}

const MOUSE_HOLD_DELAY_MS = 180;
const TOUCH_HOLD_DELAY_MS = 500;
const HOLD_MOVE_THRESHOLD_PX = 32;
const EDGE_SCROLL_ZONE_PX = 110;
const EDGE_SCROLL_MAX_STEP_PX = 16;
const EDGE_SCROLL_DELAY_MS = 150;

/**
 * @typedef {object} HoldDrag The state of one card's hold-to-drag interaction.
 * @property {HTMLElement} card - The card that can be dragged.
 * @property {HTMLElement} containerEl - The cards grid container.
 * @property {(order: string[], options?: {scrollY?: number}) => unknown} [onReorderFinished] - Saves a new order.
 * @property {ReturnType<typeof setTimeout>|null} holdTimer - Timer that starts the drag once the hold lasts long enough.
 * @property {boolean} isDragging - Whether the card is being dragged.
 * @property {number} suppressClickUntil - Time until which the click that ends a drag is ignored.
 * @property {HTMLElement|null} placeholder - Box that marks where the card will land.
 * @property {number} startX - Pointer x position when the hold began.
 * @property {number} startY - Pointer y position when the hold began.
 * @property {number} holdStartedAt - Time the hold began.
 * @property {number} activeHoldDelay - Hold time needed before the drag starts.
 * @property {number} offsetX - Pointer x distance from the card's left edge.
 * @property {number} offsetY - Pointer y distance from the card's top edge.
 * @property {number} lockedScrollY - Page scroll position while the body is pinned for a touch drag.
 * @property {Record<string, string>|null} bodyScrollLockStyles - Body styles to restore when the pin is released.
 * @property {number} previousTouchY - Last touch y position, used to scroll the page before the drag starts.
 * @property {boolean} isTouchScrolling - Whether a touch is scrolling the page instead of dragging.
 * @property {string} activePointerType - Pointer type of the current hold: mouse, pen, or touch.
 * @property {number} lastTouchPointerDown - Time of the last touch pointerdown, to ignore its duplicate touchstart.
 * @property {string[]} initialOrder - Card IDs in their order when the drag started.
 * @property {{clientX: number, clientY: number}|null} lastDragPoint - Latest pointer position during the drag.
 * @property {number|null} edgeScrollFrame - Animation frame of the edge scrolling loop.
 * @property {number} maxLockedScrollY - Largest scroll position of the pinned page.
 * @property {number} topScrollEdge - Distance from the viewport top where edge scrolling begins.
 * @property {number} dragStartedAt - Time the drag started.
 * @property {(event: PointerEvent) => void} onPointerMove - Listener for pointer movement.
 * @property {() => void} onPointerUp - Listener for the end of a pointer press.
 * @property {(event: TouchEvent) => void} onTouchMove - Listener for touch movement.
 * @property {() => void} onTouchEnd - Listener for the end of a touch.
 */

/**
 * Lists the IDs of the cards in their current order.
 *
 * @param {HTMLElement} containerEl - The cards grid container.
 * @returns {string[]} The `data-id` of every card, in grid order.
 */
function cardOrder(containerEl) {
  return Array.from(containerEl.querySelectorAll(".process-card"))
    .map((c) => c.getAttribute("data-id"))
    .filter(Boolean);
}

/**
 * Starts the hold timer; the drag begins when the hold lasts long enough without much movement.
 *
 * @param {HoldDrag} drag - The card's drag state.
 * @param {{clientX: number, clientY: number}} e - Pointer position of the press.
 * @param {number} holdDelay - Milliseconds the press must last.
 */
function beginHold(drag, e, holdDelay) {
  drag.startX = e.clientX;
  drag.startY = e.clientY;
  drag.holdStartedAt = Date.now();
  drag.activeHoldDelay = holdDelay;

  const rect = drag.card.getBoundingClientRect();
  drag.offsetX = e.clientX - rect.left;
  drag.offsetY = e.clientY - rect.top;

  drag.card.classList.add("is-holding");
  drag.holdTimer = setTimeout(() => {
    drag.holdTimer = null;
    startDragging(drag, e, rect);
  }, holdDelay);
}

/**
 * Starts a hold for a primary pointer press that is not on a control other than the drag handle.
 *
 * @param {HoldDrag} drag - The card's drag state.
 * @param {PointerEvent} e - The pointerdown event.
 */
function onPointerDown(drag, e) {
  if (e.button !== 0) return;
  const target = /** @type {Element} */ (e.target);
  const isDragHandle = target.closest(".btn-card-drag");
  if (target.closest("button, a, input, textarea, .btn-card-delete") && !isDragHandle) return;

  drag.activePointerType = e.pointerType;
  if (e.pointerType === "touch") drag.lastTouchPointerDown = Date.now();
  beginHold(drag, e, e.pointerType === "touch" ? TOUCH_HOLD_DELAY_MS : MOUSE_HOLD_DELAY_MS);

  window.addEventListener("pointermove", drag.onPointerMove);
  window.addEventListener("pointerup", drag.onPointerUp);
  window.addEventListener("pointercancel", drag.onPointerUp);
}

/**
 * Starts a hold for a single touch on the drag handle, for browsers that send no pointer events for touches.
 *
 * @param {HoldDrag} drag - The card's drag state.
 * @param {TouchEvent} e - The touchstart event.
 */
function onTouchStart(drag, e) {
  if (Date.now() - drag.lastTouchPointerDown < 100) return;
  if (e.touches.length !== 1 || !(/** @type {Element} */ (e.target).closest(".btn-card-drag"))) return;

  const touch = e.touches[0];
  drag.activePointerType = "touch";
  drag.previousTouchY = touch.clientY;
  drag.isTouchScrolling = false;
  beginHold(drag, { clientX: touch.clientX, clientY: touch.clientY }, TOUCH_HOLD_DELAY_MS);
  window.addEventListener("touchmove", drag.onTouchMove, { passive: false });
  window.addEventListener("touchend", drag.onTouchEnd);
  window.addEventListener("touchcancel", drag.onTouchEnd);
}

/**
 * Pins the page in place, so a touch drag cannot scroll it, and remembers the body styles it replaces.
 *
 * @param {HoldDrag} drag - The card's drag state.
 */
function lockBodyScroll(drag) {
  drag.lockedScrollY = window.scrollY;
  drag.maxLockedScrollY = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
  drag.bodyScrollLockStyles = {
    position: document.body.style.position,
    top: document.body.style.top,
    left: document.body.style.left,
    right: document.body.style.right,
    width: document.body.style.width,
    overflow: document.body.style.overflow,
  };
  Object.assign(document.body.style, {
    position: "fixed",
    top: `-${drag.lockedScrollY}px`,
    left: "0",
    right: "0",
    width: "100%",
    overflow: "hidden",
  });
}

/**
 * Releases the page pin set by `lockBodyScroll`, if any.
 *
 * @param {HoldDrag} drag - The card's drag state.
 * @returns {number} The page scroll offset at the drop.
 */
function unlockBodyScroll(drag) {
  let dropScrollY = window.scrollY;
  if (drag.bodyScrollLockStyles) {
    Object.assign(document.body.style, drag.bodyScrollLockStyles);
    drag.bodyScrollLockStyles = null;
    window.scrollTo(0, drag.lockedScrollY);
    // window.scrollY can lag the restore on iOS, so report the lock offset.
    dropScrollY = drag.lockedScrollY;
  }
  return dropScrollY;
}

/**
 * Lifts the card out of the grid flow so it can follow the pointer.
 *
 * @param {HTMLElement} card - The dragged card.
 * @param {DOMRect} rect - Bounds of the card before it is lifted.
 */
function liftCard(card, rect) {
  card.style.position = "fixed";
  card.style.width = `${rect.width}px`;
  card.style.height = `${rect.height}px`;
  card.style.left = `${rect.left}px`;
  card.style.top = `${rect.top}px`;
  card.style.zIndex = "1000";
  card.style.margin = "0";
  card.style.pointerEvents = "none";
}

/**
 * Clears the styles `liftCard` set.
 *
 * @param {HTMLElement} card - The dragged card.
 */
function resetCardStyles(card) {
  card.style.position = "";
  card.style.width = "";
  card.style.height = "";
  card.style.left = "";
  card.style.top = "";
  card.style.zIndex = "";
  card.style.margin = "";
  card.style.pointerEvents = "";
}

/**
 * Turns the hold into a drag: lifts the card, leaves a placeholder in its place, and starts edge scrolling.
 *
 * @param {HoldDrag} drag - The card's drag state.
 * @param {{clientX: number, clientY: number}} e - Pointer position when the drag starts.
 * @param {DOMRect} rect - Bounds of the card before it is lifted.
 */
function startDragging(drag, e, rect) {
  const { card, containerEl } = drag;
  // Measured before the scroll lock classes and pinned body unstick the header.
  const headerBottom = document.querySelector(".app-header")?.getBoundingClientRect().bottom ?? 0;
  drag.topScrollEdge = Math.max(0, headerBottom) + EDGE_SCROLL_ZONE_PX;
  drag.isDragging = true;
  card.classList.remove("is-holding");
  card.classList.add("is-dragging");
  document.documentElement.classList.add("is-reordering-cards");
  document.body.classList.add("is-reordering-cards");
  if (drag.activePointerType === "touch") lockBodyScroll(drag);

  drag.initialOrder = cardOrder(containerEl);

  const placeholder = document.createElement("div");
  placeholder.className = "card-drop-placeholder";
  placeholder.style.width = `${rect.width}px`;
  placeholder.style.height = `${rect.height}px`;
  drag.placeholder = placeholder;
  card.parentNode.insertBefore(placeholder, card);

  liftCard(card, rect);
  drag.lastDragPoint = { clientX: e.clientX, clientY: e.clientY };
  drag.dragStartedAt = Date.now();
  drag.edgeScrollFrame = requestAnimationFrame(() => scrollNearEdges(drag));
}

/**
 * Returns the scroll step for a drag point near the top or bottom of the viewport.
 *
 * @param {HoldDrag} drag - The card's drag state.
 * @param {number} clientY - Vertical pointer position.
 * @returns {number} Pixels to scroll this frame: negative scrolls up, zero means the pointer is away from the edges.
 */
function edgeScrollStep(drag, clientY) {
  const viewportHeight = window.visualViewport?.height ?? window.innerHeight;
  const bottomEdge = viewportHeight - EDGE_SCROLL_ZONE_PX;
  const depth = clientY < drag.topScrollEdge ? clientY - drag.topScrollEdge : Math.max(0, clientY - bottomEdge);
  return Math.round(EDGE_SCROLL_MAX_STEP_PX * Math.max(-1, Math.min(1, depth / EDGE_SCROLL_ZONE_PX)));
}

/**
 * Scrolls the board by step, moving the touch scroll lock when the body is pinned.
 *
 * @param {HoldDrag} drag - The card's drag state.
 * @param {number} step - Pixels to scroll; negative scrolls up.
 */
function scrollBoardBy(drag, step) {
  if (!drag.bodyScrollLockStyles) {
    window.scrollBy(0, step);
    return;
  }
  drag.lockedScrollY = Math.max(0, Math.min(drag.maxLockedScrollY, drag.lockedScrollY + step));
  document.body.style.top = `-${drag.lockedScrollY}px`;
}

/**
 * Scrolls the board while the card is held near an edge, once per animation frame until the drag ends.
 *
 * Cards are taller than a phone screen allows for a drag across a neighbor, so the board scrolls while a dragged card
 * is held near either edge. The short delay ignores the unsettled pointer positions WebKit reports while the card is
 * first lifted.
 *
 * @param {HoldDrag} drag - The card's drag state.
 */
function scrollNearEdges(drag) {
  if (!drag.isDragging || !drag.lastDragPoint) return;
  const settled = Date.now() - drag.dragStartedAt >= EDGE_SCROLL_DELAY_MS;
  const step = settled ? edgeScrollStep(drag, drag.lastDragPoint.clientY) : 0;
  if (step !== 0) {
    scrollBoardBy(drag, step);
    movePlaceholderToPoint(drag, drag.lastDragPoint);
  }
  drag.edgeScrollFrame = requestAnimationFrame(() => scrollNearEdges(drag));
}

/**
 * Cancels a pending hold when the pointer moves too far before the hold completes.
 *
 * @param {HoldDrag} drag - The card's drag state.
 * @param {{clientX: number, clientY: number}} e - Current pointer position.
 */
function cancelHoldWhenMoved(drag, e) {
  const distance = Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY);
  if (distance <= HOLD_MOVE_THRESHOLD_PX) return;
  clearTimeout(drag.holdTimer);
  drag.holdTimer = null;
  drag.card.classList.remove("is-holding");
}

/**
 * Moves the lifted card so it stays under the pointer.
 *
 * @param {HoldDrag} drag - The card's drag state.
 * @param {{clientX: number, clientY: number}} e - Current pointer position.
 */
function moveCardToPointer(drag, e) {
  drag.card.style.left = `${e.clientX - drag.offsetX}px`;
  drag.card.style.top = `${e.clientY - drag.offsetY}px`;
}

/**
 * Moves the placeholder to the slot under a point of the grid.
 *
 * @param {HoldDrag} drag - The card's drag state.
 * @param {{clientX: number, clientY: number}} e - Pointer position.
 */
function movePlaceholderToPoint(drag, e) {
  const elemBelow = document.elementFromPoint(e.clientX, e.clientY);
  if (!elemBelow) return;
  if (placeOverQuickAdd(drag, elemBelow)) return;
  placeRelativeToCard(drag, e, elemBelow);
}

/**
 * Puts the placeholder before the quick-add card when the pointer is over it.
 *
 * @param {HoldDrag} drag - The card's drag state.
 * @param {Element} elemBelow - Element under the pointer.
 * @returns {boolean} True when the pointer is over the quick-add card and the placeholder was moved.
 */
function placeOverQuickAdd(drag, elemBelow) {
  const quickAdd = elemBelow.closest(".quick-add-card");
  if (!quickAdd || quickAdd.parentNode !== drag.containerEl) return false;
  drag.containerEl.insertBefore(drag.placeholder, quickAdd);
  return true;
}

/**
 * Puts the placeholder before or after the card under the pointer, depending on which half of it the pointer is in.
 *
 * @param {HoldDrag} drag - The card's drag state.
 * @param {{clientX: number, clientY: number}} e - Pointer position.
 * @param {Element} elemBelow - Element under the pointer.
 */
function placeRelativeToCard(drag, e, elemBelow) {
  const targetCard = elemBelow.closest(".process-card");
  if (!targetCard || targetCard === drag.card || targetCard.parentNode !== drag.containerEl) return;
  const targetRect = targetCard.getBoundingClientRect();
  const targetMidpoint = targetRect.top + targetRect.height / 2;
  const isAfter =
    e.clientY > targetMidpoint ||
    (Math.abs(e.clientY - targetMidpoint) < 30 && e.clientX > targetRect.left + targetRect.width / 2);
  const insertionPoint = isAfter ? targetCard.nextSibling : targetCard;
  drag.containerEl.insertBefore(drag.placeholder, insertionPoint);
}

/**
 * Handles a touch move before the drag has started: starts it when the hold is long enough, otherwise scrolls the page.
 *
 * @param {HoldDrag} drag - The card's drag state.
 * @param {{clientX: number, clientY: number}} e - Current touch position.
 */
function movePendingTouch(drag, e) {
  if (drag.holdTimer !== null) {
    const distance = Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY);
    if (Date.now() - drag.holdStartedAt >= drag.activeHoldDelay) {
      clearTimeout(drag.holdTimer);
      drag.holdTimer = null;
      startDragging(drag, e, drag.card.getBoundingClientRect());
    } else if (distance > HOLD_MOVE_THRESHOLD_PX) {
      cancelHoldWhenMoved(drag, e);
      drag.isTouchScrolling = true;
      window.scrollBy(0, drag.startY - e.clientY);
    }
  } else if (drag.isTouchScrolling) {
    window.scrollBy(0, drag.previousTouchY - e.clientY);
  }
  drag.previousTouchY = e.clientY;
}

/**
 * Follows the pointer: cancels or scrolls before the drag, and moves the card and placeholder during it.
 *
 * @param {HoldDrag} drag - The card's drag state.
 * @param {PointerEvent} e - The pointermove event.
 */
function onPointerMove(drag, e) {
  if (!drag.isDragging) {
    if (drag.activePointerType === "touch") movePendingTouch(drag, e);
    else cancelHoldWhenMoved(drag, e);
    if (!drag.isDragging) return;
  }

  if (drag.activePointerType === "touch" && e.cancelable) e.preventDefault();
  moveCardToPointer(drag, e);
  drag.lastDragPoint = { clientX: e.clientX, clientY: e.clientY };

  movePlaceholderToPoint(drag, e);
}

/**
 * Follows a single touch like a pointer move, for browsers that send no pointer events for touches.
 *
 * @param {HoldDrag} drag - The card's drag state.
 * @param {TouchEvent} e - The touchmove event.
 */
function onTouchMove(drag, e) {
  if (e.touches.length !== 1) return;
  const touch = e.touches[0];
  const point = { clientX: touch.clientX, clientY: touch.clientY };
  if (!drag.isDragging) movePendingTouch(drag, point);
  if (!drag.isDragging) return;

  if (e.cancelable) e.preventDefault();
  moveCardToPointer(drag, point);
  drag.lastDragPoint = point;
  movePlaceholderToPoint(drag, point);
}

/**
 * Removes the touch listeners and ends the press.
 *
 * @param {HoldDrag} drag - The card's drag state.
 */
function onTouchEnd(drag) {
  window.removeEventListener("touchmove", drag.onTouchMove);
  window.removeEventListener("touchend", drag.onTouchEnd);
  window.removeEventListener("touchcancel", drag.onTouchEnd);
  onPointerUp(drag);
}

/**
 * Ends the press: drops the card at the placeholder and reports the new order when it changed.
 *
 * @param {HoldDrag} drag - The card's drag state.
 */
function onPointerUp(drag) {
  const { card, containerEl } = drag;
  clearTimeout(drag.holdTimer);
  card.classList.remove("is-holding");

  window.removeEventListener("pointermove", drag.onPointerMove);
  window.removeEventListener("pointerup", drag.onPointerUp);
  window.removeEventListener("pointercancel", drag.onPointerUp);
  drag.isTouchScrolling = false;

  if (!drag.isDragging) return;

  cancelAnimationFrame(drag.edgeScrollFrame);
  drag.edgeScrollFrame = null;
  drag.lastDragPoint = null;
  drag.suppressClickUntil = Date.now() + 350;

  resetCardStyles(card);
  card.classList.remove("is-dragging");
  document.documentElement.classList.remove("is-reordering-cards");
  document.body.classList.remove("is-reordering-cards");
  const dropScrollY = unlockBodyScroll(drag);

  if (drag.placeholder && drag.placeholder.parentNode) {
    drag.placeholder.parentNode.insertBefore(card, drag.placeholder);
    drag.placeholder.remove();
    drag.placeholder = null;
  }

  drag.isDragging = false;

  const newOrder = cardOrder(containerEl);
  const hasChanged =
    newOrder.length !== drag.initialOrder.length || newOrder.some((id, idx) => id !== drag.initialOrder[idx]);

  if (hasChanged && typeof drag.onReorderFinished === "function") {
    drag.onReorderFinished(newOrder, { scrollY: dropScrollY });
  }
}

/**
 * Lets the arrow keys on the drag handle move the card one place and save the new order.
 *
 * @param {HoldDrag} drag - The card's drag state.
 * @param {HTMLElement} dragHandle - The card's drag handle.
 */
function bindKeyboardReorder(drag, dragHandle) {
  const { card, containerEl } = drag;
  dragHandle.addEventListener("keydown", (event) => {
    const direction = event.key === "ArrowUp" ? -1 : event.key === "ArrowDown" ? 1 : 0;
    if (!direction) return;
    const cards = Array.from(containerEl.querySelectorAll(".process-card"));
    const currentIndex = cards.indexOf(card);
    const nextCard = cards[currentIndex + direction];
    if (!nextCard) return;
    event.preventDefault();
    if (direction < 0) containerEl.insertBefore(card, nextCard);
    else containerEl.insertBefore(card, nextCard.nextSibling);
    Promise.resolve(drag.onReorderFinished?.(cardOrder(containerEl))).finally(() => {
      const refreshedHandle = /** @type {HTMLElement | null | undefined} */ (
        Array.from(containerEl.querySelectorAll(".process-card"))
          .find((item) => item.getAttribute("data-id") === card.getAttribute("data-id"))
          ?.querySelector(".btn-card-drag")
      );
      refreshedHandle?.focus();
    });
  });
}

/**
 * Enables hold-to-drag reordering on a process card.
 *
 * @param {HTMLElement} card - The process card element.
 * @param {HTMLElement} containerEl - The cards grid container.
 * @param {(order: string[], options?: {scrollY?: number}) => unknown} onReorderFinished - Callback when user finishes
 *   reordering, receives array of job IDs and the page scroll offset at the drop.
 * @returns {() => boolean} Tells whether a drag, or the click that ends one, is in progress.
 */
function enableHoldToDrag(card, containerEl, onReorderFinished) {
  const dragHandle = /** @type {HTMLElement | null} */ (card.querySelector(".btn-card-drag"));
  if (dragHandle) dragHandle.style.touchAction = "none";

  /** @type {HoldDrag} */
  const drag = {
    card,
    containerEl,
    onReorderFinished,
    holdTimer: null,
    isDragging: false,
    suppressClickUntil: 0,
    placeholder: null,
    startX: 0,
    startY: 0,
    holdStartedAt: 0,
    activeHoldDelay: MOUSE_HOLD_DELAY_MS,
    offsetX: 0,
    offsetY: 0,
    lockedScrollY: 0,
    bodyScrollLockStyles: null,
    previousTouchY: 0,
    isTouchScrolling: false,
    activePointerType: "mouse",
    lastTouchPointerDown: Number.NEGATIVE_INFINITY,
    initialOrder: [],
    lastDragPoint: null,
    edgeScrollFrame: null,
    maxLockedScrollY: 0,
    topScrollEdge: EDGE_SCROLL_ZONE_PX,
    dragStartedAt: 0,
    onPointerMove: (e) => onPointerMove(drag, e),
    onPointerUp: () => onPointerUp(drag),
    onTouchMove: (e) => onTouchMove(drag, e),
    onTouchEnd: () => onTouchEnd(drag),
  };

  card.addEventListener("pointerdown", (e) => onPointerDown(drag, e));
  card.addEventListener("touchstart", (e) => onTouchStart(drag, e), { passive: true });
  if (dragHandle) bindKeyboardReorder(drag, dragHandle);
  card.addEventListener("contextmenu", (event) => {
    if (drag.holdTimer !== null || drag.isDragging) event.preventDefault();
  });

  return () => drag.isDragging || Date.now() < drag.suppressClickUntil;
}
