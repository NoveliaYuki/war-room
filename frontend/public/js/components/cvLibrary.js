/**
 * @fileoverview Dialog for the shared library of CV versions: lists every uploaded PDF and lets the user upload,
 *   download, or delete one.
 */

import { api } from "../api.js";
import { activateModal } from "../modalA11y.js";
import { icon } from "../icons.js";
import { escapeAttr, escapeHtml } from "../utils/sanitize.js";
import { showToast } from "../utils/toast.js";
import { confirmAction } from "../utils/confirmDialog.js";
import { getLocale, t } from "../i18n.js";

/**
 * Formats an upload timestamp for the user's locale.
 *
 * @param {string|number|null|undefined} value - Upload time as a Unix timestamp in seconds or milliseconds, or a date
 *   string.
 * @returns {string} The medium date and short time in the selected language, or the "unavailable" text when it cannot
 *   be read.
 */
export function formatCvUploadDate(value) {
  if (value === null || value === undefined || value === "") return t("date.unavailable");
  const numeric = typeof value === "number" || /^\d+(?:\.\d+)?$/.test(String(value)) ? Number(value) : null;
  const timestamp = numeric === null ? value : numeric < 1e12 ? numeric * 1000 : numeric;
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return t("date.unavailable");
  return new Intl.DateTimeFormat(getLocale(), { dateStyle: "medium", timeStyle: "short" }).format(date);
}

function versionsFrom(response) {
  return Array.isArray(response) ? response : Array.isArray(response?.versions) ? response.versions : [];
}

/**
 * Renders the library dialog with an empty version list.
 *
 * @returns {string} Markup of the header, upload control, status line, and list container.
 */
function renderLibraryShell() {
  return `
      <div class="modal-header data-transfer-header">
        <div><div class="modal-title">${escapeHtml(t("cv.title"))}</div><div class="modal-company">${escapeHtml(t("cv.subtitle"))}</div></div>
        <button class="btn-secondary" id="btn-close-cv-library" type="button" aria-label="${escapeAttr(t("common.close"))}">${icon("close", 18)}</button>
      </div>
      <div class="data-transfer-content cv-library-content">
        <div class="cv-library-toolbar"><button id="btn-cv-library-upload" class="btn-primary cv-upload-label" type="button">${icon("plus", 15)} ${escapeHtml(t("cv.upload"))}</button>
          <input id="cv-library-upload-file" class="cv-library-file-input" type="file" accept="application/pdf,.pdf" aria-label="${escapeAttr(t("cv.chooseFile"))}" tabindex="-1" />
        </div>
        <div class="data-transfer-status" id="cv-library-status" role="status" aria-live="polite"></div>
        <div id="cv-version-list" class="cv-version-list" aria-live="polite"></div>
      </div>`;
}

/**
 * Renders the message shown when no CV has been uploaded.
 *
 * @returns {string} Markup of the empty state.
 */
function renderEmptyLibrary() {
  return `<div class="cv-library-empty" role="status"><span class="cv-library-empty-icon" aria-hidden="true">${icon("fileText", 20)}</span><div class="cv-library-empty-copy"><strong>${escapeHtml(t("cv.emptyTitle"))}</strong><span>${escapeHtml(t("cv.emptyBody"))}</span></div></div>`;
}

/**
 * Renders one version with its download and delete buttons.
 *
 * @param {Record<string, any>} version - A CV version from the API.
 * @param {string|undefined} latestId - ID of the highest numbered version, which gets the "latest" label.
 * @returns {string} Markup of the row.
 */
function renderVersionRow(version, latestId) {
  return `
        <article class="cv-version-row">
          <div class="cv-version-info"><div class="cv-version-heading"><strong>${escapeHtml(t("cv.version", { version: version.version_number }))}</strong>${version.id === latestId ? `<span class="cv-version-latest">${escapeHtml(t("cv.latest"))}</span>` : ""}</div>
            <span class="cv-version-filename" title="${escapeAttr(version.original_name)}">${escapeHtml(version.original_name)}</span>
            <span class="cv-version-date">${escapeHtml(t("cv.uploadedOn", { date: formatCvUploadDate(version.uploaded_at) }))}</span>
          </div>
          <div class="cv-version-actions">
            <button class="btn-secondary cv-version-download" type="button" data-id="${escapeAttr(version.id)}" data-name="${escapeAttr(version.original_name)}" aria-label="${escapeAttr(t("cv.downloadLabel", { version: version.version_number }))}">${icon("download", 14)}<span>${escapeHtml(t("common.download"))}</span></button>
            <button class="btn-danger cv-version-delete" type="button" data-id="${escapeAttr(version.id)}" data-version="${escapeAttr(version.version_number)}" aria-label="${escapeAttr(t("cv.deleteLabel", { version: version.version_number }))}">${icon("trash", 14)}<span>${escapeHtml(t("common.delete"))}</span></button>
          </div>
        </article>`;
}

/**
 * Downloads a version as a file through a temporary link.
 *
 * @param {HTMLButtonElement} button - The download button; it is disabled while the file loads.
 */
async function downloadVersion(button) {
  button.disabled = true;
  try {
    const blob = await api.downloadCvVersion(button.dataset.id);
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = button.dataset.name || "cv.pdf";
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch (error) {
    showToast(error.message || t("cv.downloadFailed"), "error");
  } finally {
    button.disabled = false;
  }
}

/**
 * Moves focus to a version's delete button, so keyboard users keep their place after the list reloads.
 *
 * @param {Element} modalEl - The library dialog.
 * @param {string|undefined} id - ID of the version whose button should be focused.
 * @param {number} [fallbackIndex=0] - Position of the button to focus when that version no longer exists.
 */
function focusCvVersionDelete(modalEl, id, fallbackIndex = 0) {
  const buttons = /** @type {HTMLButtonElement[]} */ ([...modalEl.querySelectorAll(".cv-version-delete")]);
  const fallback = buttons[Math.max(0, Math.min(fallbackIndex, buttons.length - 1))];
  (
    buttons.find((button) => button.dataset.id === id) ||
    fallback ||
    /** @type {HTMLElement|null} */ (modalEl.querySelector("#btn-cv-library-upload"))
  )?.focus();
}

/**
 * Deletes a version after the user confirms, then reloads the list.
 *
 * @param {Element} modalEl - The library dialog.
 * @param {HTMLButtonElement} button - The delete button of the version.
 * @param {Element} status - Status line that receives an error message.
 */
async function deleteVersion(modalEl, button, status) {
  const fallbackIndex = [...modalEl.querySelectorAll(".cv-version-delete")].indexOf(button);
  const confirmed = await confirmAction({
    title: t("cv.deleteTitle", { version: button.dataset.version }),
    message: t("cv.deleteMessage"),
    confirmLabel: t("cv.deleteConfirm"),
    danger: true,
  });
  if (!confirmed) return;
  button.disabled = true;
  try {
    await api.deleteCvVersion(button.dataset.id);
    showToast(t("cv.deleted"), "success");
    await refreshList(modalEl);
    focusCvVersionDelete(modalEl, button.dataset.id, fallbackIndex);
  } catch (error) {
    status.textContent = error.message || t("cv.deleteFailed");
    button.disabled = false;
  }
}

/**
 * Reloads the versions and fills the list.
 *
 * @param {Element} modalEl - The library dialog.
 */
async function refreshList(modalEl) {
  const list = modalEl.querySelector("#cv-version-list");
  const status = modalEl.querySelector("#cv-library-status");
  if (!list || !status) return;
  list.innerHTML = "";
  status.textContent = t("cv.loading");
  try {
    const versions = versionsFrom(await api.getCvVersions());
    status.textContent = "";
    if (!versions.length) {
      list.innerHTML = renderEmptyLibrary();
      return;
    }
    const latestVersion = versions.reduce(
      (latest, version) =>
        !latest || Number(version.version_number) > Number(latest.version_number) ? version : latest,
      null,
    );
    list.innerHTML = versions.map((version) => renderVersionRow(version, latestVersion?.id)).join("");
    /** @type {NodeListOf<HTMLButtonElement>} */ (list.querySelectorAll(".cv-version-download")).forEach((button) =>
      button.addEventListener("click", () => downloadVersion(button)),
    );
    /** @type {NodeListOf<HTMLButtonElement>} */ (list.querySelectorAll(".cv-version-delete")).forEach((button) =>
      button.addEventListener("click", () => deleteVersion(modalEl, button, status)),
    );
  } catch (error) {
    status.textContent = error.message || t("cv.loadFailed");
    list.innerHTML = `<button class="btn-secondary" id="btn-cv-library-retry" type="button">${escapeHtml(t("common.tryAgain"))}</button>`;
    list.querySelector("#btn-cv-library-retry").addEventListener("click", () => refreshList(modalEl));
  }
}

/**
 * Wires the upload button and file input; a successful upload renders the library again.
 *
 * @param {Element} modalEl - The library dialog.
 * @param {(focusSelector?: string) => Promise<void>} reload - Renders the whole library again.
 */
function bindUpload(modalEl, reload) {
  const input = /** @type {HTMLInputElement} */ (modalEl.querySelector("#cv-library-upload-file"));
  modalEl.querySelector("#btn-cv-library-upload").addEventListener("click", () => input.click());
  input.addEventListener("change", async () => {
    const file = input.files?.[0];
    if (!file) return;
    const status = modalEl.querySelector("#cv-library-status");
    status.textContent = t("cv.uploading");
    input.disabled = true;
    try {
      await api.uploadCvVersion(file);
      showToast(t("cv.uploaded"), "success");
      await reload("#btn-cv-library-upload");
    } catch (error) {
      status.textContent = error.message || t("cv.uploadFailed");
      input.disabled = false;
      input.value = "";
      /** @type {HTMLElement|null} */ (modalEl.querySelector("#btn-cv-library-upload"))?.focus();
    }
  });
}

/**
 * Renders and wires the standalone shared CV version library.
 *
 * @param {Element} modalEl - The modal element that receives the library.
 * @param {() => void} onClose - Called when the user closes the library.
 */
export async function openCvLibrary(modalEl, onClose) {
  const load = async (focusSelector = "#btn-cv-library-upload") => {
    modalEl.innerHTML = renderLibraryShell();
    modalEl.querySelector("#btn-close-cv-library").addEventListener("click", onClose);
    bindUpload(modalEl, load);
    activateModal(/** @type {HTMLElement} */ (modalEl), focusSelector);
    await refreshList(modalEl);
  };
  await load();
}
