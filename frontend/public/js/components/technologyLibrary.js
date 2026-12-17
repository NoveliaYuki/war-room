/**
 * @fileoverview Dialog for the shared technology catalog: lists the known technologies and lets the user search, add,
 *   edit, and remove them together with their aliases.
 */

import { api } from "../api.js";
import { activateModal } from "../modalA11y.js";
import { icon } from "../icons.js";
import { escapeAttr, escapeHtml } from "../utils/sanitize.js";
import { showToast } from "../utils/toast.js";
import { t } from "../i18n.js";
import { companyText } from "../utils/labels.js";

/**
 * @typedef {Omit<Element, "querySelector" | "querySelectorAll"> & {
 *   querySelector: (selectors: string) => any,
 *   querySelectorAll: (selectors: string) => any,
 * }} LibraryRoot The dialog element. Its queries return `any` because every selector names markup this file rendered.
 */

/**
 * @typedef {object} Library The state of one open catalog manager.
 * @property {LibraryRoot} modalEl - The dialog element.
 * @property {string} editingID - ID of the technology loaded into the form, or "" when the form adds a new one.
 * @property {string} pendingRemovalID - ID of the technology whose removal is waiting for confirmation, or "".
 * @property {Array<Record<string, any>>} technologies - The catalog as last loaded.
 */

/**
 * Renders the dialog with an empty catalog.
 *
 * @returns {string} Markup of the header, the add form, the search field, and the list container.
 */
function renderLibraryShell() {
  return `
    <div class="modal-header data-transfer-header"><div><div class="modal-title">${escapeHtml(t("technologies.title"))}</div><div class="modal-company">${escapeHtml(t("technologies.subtitle"))}</div></div><button class="btn-secondary" id="btn-close-technology-library" type="button" aria-label="${escapeAttr(t("common.close"))}">${icon("close", 18)}</button></div>
    <div class="data-transfer-content technology-library-content">
      <details id="technology-form-disclosure" class="technology-form-disclosure">
        <summary class="technology-form-disclosure-summary"><span>${escapeHtml(t("technologies.add"))}</span>${icon("chevronDown", 16)}</summary>
        <form id="technology-form" class="technology-form">
          <label for="technology-name">${escapeHtml(t("technologies.canonicalName"))}</label><input id="technology-name" name="name" maxlength="80" required placeholder="${escapeAttr(t("technologies.namePlaceholder"))}" />
          <label for="technology-aliases">${escapeHtml(t("technologies.aliases"))} <span>${escapeHtml(t("technologies.aliasesHint"))}</span></label><textarea id="technology-aliases" name="aliases" maxlength="500" rows="2" placeholder="${escapeAttr(t("technologies.aliasesPlaceholder"))}"></textarea>
          <div class="technology-form-actions"><button id="technology-save" class="btn-primary" type="submit">${icon("plus", 14)} ${escapeHtml(t("technologies.add"))}</button><button id="technology-cancel-edit" class="btn-secondary" type="button" hidden>${escapeHtml(t("technologies.cancelEdit"))}</button></div>
        </form>
      </details>
      <div class="technology-library-list-heading"><strong>${escapeHtml(t("technologies.heading"))}</strong><span id="technology-library-count" aria-live="polite"></span></div>
      <label class="technology-library-search"><input id="technology-library-search" type="search" aria-label="${escapeAttr(t("technologies.searchLabel"))}" placeholder="${escapeAttr(t("technologies.searchPlaceholder"))}" autocomplete="off" /></label>
      <div id="technology-library-status" class="data-transfer-status" role="status" aria-live="polite"></div>
      <div id="technology-library-list" class="technology-library-list"></div>
    </div>`;
}

/**
 * Clears the form and returns it to adding a new technology.
 *
 * @param {Library} lib - The open manager.
 */
function resetForm(lib) {
  const { modalEl } = lib;
  lib.editingID = "";
  const form = modalEl.querySelector("#technology-form");
  const disclosure = modalEl.querySelector("#technology-form-disclosure");
  const restoreFocus = form.contains(document.activeElement);
  form.reset();
  disclosure.open = false;
  modalEl.querySelector("#technology-save").innerHTML = `${icon("plus", 14)} ${escapeHtml(t("technologies.add"))}`;
  modalEl.querySelector("#technology-cancel-edit").hidden = true;
  if (restoreFocus) disclosure.querySelector("summary")?.focus();
}

/**
 * Creates the technology in the form, or saves the one being edited.
 *
 * @param {Library} lib - The open manager.
 * @param {Event} event - The submit event of the form.
 */
async function saveTechnology(lib, event) {
  const { modalEl } = lib;
  event.preventDefault();
  const name = modalEl.querySelector("#technology-name").value;
  const aliases = modalEl
    .querySelector("#technology-aliases")
    .value.split(/[\n,]/)
    .map((alias) => alias.trim())
    .filter(Boolean);
  const payload = { name, aliases };
  const wasEditing = Boolean(lib.editingID);
  const button = modalEl.querySelector("#technology-save");
  button.disabled = true;
  try {
    if (lib.editingID) await api.updateTechnology(lib.editingID, payload);
    else await api.createTechnology(payload);
    resetForm(lib);
    modalEl.querySelector("#technology-library-search").value = "";
    showToast(t(wasEditing ? "technologies.updated" : "technologies.added"), "success");
    await refreshList(lib);
  } catch (error) {
    modalEl.querySelector("#technology-library-status").textContent = error.message || t("technologies.saveFailed");
  } finally {
    button.disabled = false;
  }
}

/**
 * Loads the catalog and shows it, or shows a retry button when it cannot be loaded.
 *
 * @param {Library} lib - The open manager.
 */
async function refreshList(lib) {
  const { modalEl } = lib;
  const list = modalEl.querySelector("#technology-library-list");
  const status = modalEl.querySelector("#technology-library-status");
  status.textContent = t("technologies.loading");
  try {
    lib.technologies = await api.getTechnologies();
    status.textContent = "";
    renderList(lib);
  } catch (error) {
    status.textContent = error.message || t("technologies.loadFailed");
    list.innerHTML = `<button class="btn-secondary" id="technology-retry" type="button">${escapeHtml(t("common.tryAgain"))}</button>`;
  }
}

/**
 * Shows the technologies that match the search text, with their count.
 *
 * @param {Library} lib - The open manager.
 */
function renderList(lib) {
  const { modalEl, technologies } = lib;
  const query = modalEl.querySelector("#technology-library-search").value.trim().toLocaleLowerCase();
  const matches = technologies.filter((item) =>
    [item.name, ...(item.aliases || [])].some((value) => value.toLocaleLowerCase().includes(query)),
  );
  const count = modalEl.querySelector("#technology-library-count");
  count.textContent = query
    ? t("technologies.matchCount", { matches: matches.length, total: technologies.length })
    : t("technologies.totalCount", { count: technologies.length });
  if (!technologies.length) {
    modalEl.querySelector("#technology-library-list").innerHTML =
      `<p class="technology-library-empty">${escapeHtml(t("technologies.empty"))}</p>`;
    return;
  }
  modalEl.querySelector("#technology-library-list").innerHTML = matches.length
    ? matches.map((item) => renderTechnologyRow(item, lib.pendingRemovalID)).join("")
    : `<p class="technology-library-empty">${escapeHtml(t("technologies.noMatch", { query }))}</p>`;
}

/**
 * Renders one technology with its aliases, process count, and actions.
 *
 * @param {Record<string, any>} item - A catalog technology with its aliases and the processes that use it.
 * @param {string} pendingRemovalID - ID of the technology whose removal is waiting for confirmation.
 * @returns {string} Markup of the row; the pending technology also shows the processes that would lose it.
 */
function renderTechnologyRow(item, pendingRemovalID) {
  const aliases = item.aliases || [];
  const jobs = item.jobs || [];
  const impact =
    pendingRemovalID === item.id
      ? `<div class="technology-removal-impact"><strong>${escapeHtml(t("technologies.usedBy", { count: jobs.length }))}</strong>${jobs.length ? `<ul>${jobs.map((job) => `<li>${escapeHtml(companyText(job.company_name))} — ${escapeHtml(job.position_title)}</li>`).join("")}</ul><button class="btn-danger technology-remove-assignments" type="button" data-id="${escapeAttr(item.id)}">${escapeHtml(t("technologies.removeEverywhere"))}</button>` : `<button class="btn-danger technology-confirm-delete" type="button" data-id="${escapeAttr(item.id)}">${escapeHtml(t("technologies.delete"))}</button>`}</div>`
      : "";
  const aliasMarkup = aliases.length
    ? `<div class="technology-catalog-aliases" aria-label="${escapeAttr(t("technologies.aliases"))}"><span class="technology-catalog-alias-label">${escapeHtml(t("technologies.aliases"))}</span>${aliases.map((alias) => `<span class="technology-catalog-alias">${escapeHtml(alias)}</span>`).join("")}</div>`
    : "";
  return `<article class="technology-catalog-row"><div class="technology-catalog-info"><strong>${escapeHtml(item.name)}</strong>${aliasMarkup}<span>${escapeHtml(t("technologies.processCount", { count: jobs.length }))}</span></div><div class="technology-catalog-actions"><button class="btn-secondary technology-edit" type="button" data-id="${escapeAttr(item.id)}">${escapeHtml(t("common.edit"))}</button><button class="btn-secondary technology-remove" type="button" data-id="${escapeAttr(item.id)}">${escapeHtml(t("common.remove"))}</button></div>${impact}</article>`;
}

/**
 * Moves focus to a technology's remove button, so keyboard users keep their place after the list reloads.
 *
 * @param {LibraryRoot} modalEl - The dialog element.
 * @param {string} id - ID of the technology whose button should be focused.
 * @param {number} [fallbackIndex=0] - Position of the button to focus when that technology no longer exists.
 */
function focusTechnologyRemove(modalEl, id, fallbackIndex = 0) {
  const buttons = [...modalEl.querySelectorAll(".technology-remove")];
  const fallback = buttons[Math.max(0, Math.min(fallbackIndex, buttons.length - 1))];
  (
    buttons.find((removeButton) => removeButton.dataset.id === id) ||
    fallback ||
    modalEl.querySelector("#technology-library-search") ||
    modalEl.querySelector("#btn-close-technology-library")
  )?.focus();
}

/**
 * Loads a technology into the form for editing.
 *
 * @param {Library} lib - The open manager.
 * @param {Record<string, any>} item - The technology to edit.
 */
function startEditing(lib, item) {
  const { modalEl } = lib;
  lib.editingID = item.id;
  modalEl.querySelector("#technology-form-disclosure").open = true;
  modalEl.querySelector("#technology-name").value = item.name;
  modalEl.querySelector("#technology-aliases").value = (item.aliases || []).join(", ");
  modalEl.querySelector("#technology-save").innerHTML = `${icon("check", 14)} ${escapeHtml(t("common.saveChanges"))}`;
  modalEl.querySelector("#technology-cancel-edit").hidden = false;
  modalEl.querySelector("#technology-name").focus();
}

/**
 * Handles a click on a row button: retry, edit, remove, or a confirmation.
 *
 * @param {Library} lib - The open manager.
 * @param {Event} event - The click on the list.
 */
async function handleCatalogAction(lib, event) {
  const button = /** @type {HTMLElement} */ (event.target).closest("button");
  if (!button) return;
  if (button.id === "technology-retry") {
    void refreshList(lib);
    return;
  }
  const item = await catalogItem(button.dataset.id);
  if (!item) return;
  if (button.classList.contains("technology-edit")) {
    startEditing(lib, item);
    return;
  }
  if (button.classList.contains("technology-remove")) {
    lib.pendingRemovalID = lib.pendingRemovalID === item.id ? "" : item.id;
    await refreshList(lib);
    focusTechnologyRemove(lib.modalEl, item.id);
    return;
  }
  if (button.classList.contains("technology-confirm-delete")) void deleteTechnology(lib, item.id);
  if (button.classList.contains("technology-remove-assignments")) void removeAssignmentsAndDelete(lib, item.id);
}

/**
 * Looks up a technology in the freshly loaded catalog.
 *
 * @param {string} id - ID of the technology.
 * @returns {Promise<Record<string, any>|undefined>} The technology, or undefined when it no longer exists.
 */
async function catalogItem(id) {
  return (await api.getTechnologies()).find((item) => item.id === id);
}

/**
 * Deletes a technology that no process uses.
 *
 * @param {Library} lib - The open manager.
 * @param {string} id - ID of the technology.
 */
async function deleteTechnology(lib, id) {
  const { modalEl } = lib;
  const fallbackIndex = [...modalEl.querySelectorAll(".technology-remove")].findIndex(
    (button) => button.dataset.id === id,
  );
  try {
    await api.deleteTechnology(id);
    lib.pendingRemovalID = "";
    showToast(t("technologies.deleted"), "success");
    await refreshList(lib);
    focusTechnologyRemove(modalEl, id, fallbackIndex);
  } catch (error) {
    modalEl.querySelector("#technology-library-status").textContent = error.message || t("technologies.deleteFailed");
  }
}

/**
 * Removes a technology from every process that uses it, then deletes it.
 *
 * @param {Library} lib - The open manager.
 * @param {string} id - ID of the technology.
 */
async function removeAssignmentsAndDelete(lib, id) {
  const { modalEl } = lib;
  const fallbackIndex = [...modalEl.querySelectorAll(".technology-remove")].findIndex(
    (button) => button.dataset.id === id,
  );
  const button = modalEl.querySelector(".technology-remove-assignments");
  if (button) button.disabled = true;
  try {
    await api.removeTechnologyAssignments(id);
    await api.deleteTechnology(id);
    lib.pendingRemovalID = "";
    showToast(t("technologies.removedEverywhere"), "success");
    await refreshList(lib);
    focusTechnologyRemove(modalEl, id, fallbackIndex);
  } catch (error) {
    if (button) button.disabled = false;
    await refreshList(lib);
    modalEl.querySelector("#technology-library-status").textContent = error.message || t("technologies.removeFailed");
    focusTechnologyRemove(modalEl, id, fallbackIndex);
  }
}

/**
 * Opens the shared technology catalog manager.
 *
 * @param {Element} modalEl - The modal element that receives the catalog manager.
 * @param {() => void} onClose - Called when the user closes the manager.
 */
export async function openTechnologyLibrary(modalEl, onClose) {
  const lib = /** @type {Library} */ ({ modalEl, editingID: "", pendingRemovalID: "", technologies: [] });
  modalEl.innerHTML = renderLibraryShell();
  activateModal(/** @type {HTMLElement} */ (modalEl), "#btn-close-technology-library");
  lib.modalEl.querySelector("#btn-close-technology-library").addEventListener("click", onClose);
  lib.modalEl.querySelector("#technology-cancel-edit").addEventListener("click", () => resetForm(lib));
  lib.modalEl.querySelector("#technology-form").addEventListener("submit", (event) => saveTechnology(lib, event));
  lib.modalEl
    .querySelector("#technology-library-list")
    .addEventListener("click", (event) => handleCatalogAction(lib, event));
  lib.modalEl.querySelector("#technology-library-search").addEventListener("input", () => renderList(lib));
  await refreshList(lib);
}
