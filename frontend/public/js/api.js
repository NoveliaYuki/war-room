/**
 * @fileoverview Clean async API fetch wrapper for client-server communication.
 */

import { t } from "./i18n.js";
import { serverMessage } from "./utils/serverMessages.js";

/**
 * Fetches a resource, reporting a failed connection in the selected language.
 * @param {Parameters<typeof fetch>} request - The fetch arguments.
 * @returns {Promise<Response>} The server response, whatever its status.
 */
async function send(...request) {
  try {
    return await fetch(...request);
  } catch (error) {
    if (error?.name === "AbortError") throw error;
    throw new Error(t("api.networkError"), { cause: error });
  }
}

/**
 * Throws the server's error message in the selected language, or fallback when it sent none.
 * @param {Response} res - The failed response.
 * @param {string} fallback - Message used when the response carries no error text.
 * @returns {Promise<never>} Never resolves; always rejects with the server's message.
 */
async function throwResponseError(res, fallback) {
  let body = {};
  try {
    body = await res.json();
  } catch {
    /* A response without a JSON body gets the fallback. */
  }
  throw new Error(serverMessage(body?.error, fallback));
}

/**
 * Encodes an identifier as one safe API path segment.
 * @param {string|number} value - Identifier to place in a URL path.
 * @returns {string} The percent-encoded identifier.
 */
function pathSegment(value) {
  return encodeURIComponent(String(value));
}

/** Sends typed API requests for jobs, stages, questions, and attachments. */
const backendApi = {
  /**
   * Builds the URL that serves a company's logo, which the server resolves from its name or website domain.
   * @param {string} companyName - Company name shown on the card.
   * @param {string} [companyDomain] - Website domain that identifies the company, when known.
   * @param {string} [jobId] - Process the logo is shown for, when known.
   * @returns {string} Same-origin URL of the logo image.
   */
  getCompanyLogoUrl(companyName, companyDomain, jobId) {
    return `/api/company-logo?company=${encodeURIComponent(companyName)}&domain=${encodeURIComponent(companyDomain || "")}&job_id=${encodeURIComponent(jobId || "")}`;
  },

  /**
   * Returns the signed-in user, or null when not signed in.
   * @returns {Promise<ApiRecord|null>} The account record, or null without a valid session.
   */
  async getAuthMe() {
    const res = await send("/api/auth/me", { credentials: "same-origin", cache: "no-store" });
    if (!res.ok) return null;
    return res.json();
  },

  /**
   * Ends only the current device's session.
   * @returns {Promise<ApiRecord>} The server confirmation.
   */
  async signOut() {
    const res = await send("/api/auth/signout", { method: "POST" });
    if (!res.ok) throw new Error(t("api.httpError", { status: res.status }));
    return res.json();
  },

  /**
   * Uploads a new custom profile picture (PNG or JPEG, up to 5 MiB).
   * @param {File} file - Image chosen by the user.
   * @returns {Promise<ApiRecord>} The updated account record.
   */
  async uploadAvatar(file) {
    const form = new FormData();
    form.append("file", file);
    const res = await send("/api/account/avatar", { method: "POST", body: form });
    if (!res.ok) {
      const error = await res.json().catch(() => ({ error: t("api.updatePhotoFailed") }));
      throw new Error(serverMessage(error.error, t("api.updatePhotoFailed")));
    }
    return res.json();
  },

  /**
   * Reverts to the Google-provided photo (or fallback initial) by clearing the custom avatar.
   * @returns {Promise<ApiRecord>} The updated account record.
   */
  async removeAvatar() {
    const res = await send("/api/account/avatar", { method: "DELETE" });
    if (!res.ok) throw new Error(t("api.httpError", { status: res.status }));
    return res.json();
  },
  /**
   * Downloads an encrypted portable backup.
   * @returns {Promise<Blob>} The backup file contents.
   */
  async exportBackup() {
    const res = await send("/api/backup/export");
    if (!res.ok) {
      const error = await res.json().catch(() => ({ error: t("api.createBackupFailed") }));
      throw new Error(serverMessage(error.error, t("api.createBackupFailed")));
    }
    return res.blob();
  },

  /**
   * Imports an encrypted backup, decrypting it before replacing saved processes.
   * @param {File} file - Backup file chosen by the user.
   * @param {boolean} [allowEmpty] - Whether a backup without processes may replace the saved data.
   * @returns {Promise<ApiRecord>} The result reported by the server.
   */
  async importBackup(file, allowEmpty = false) {
    const form = new FormData();
    form.append("backup", file);
    form.append("allow_empty", String(allowEmpty));
    const res = await send("/api/backup/import", { method: "POST", body: form });
    if (!res.ok) {
      const error = await res.json().catch(() => ({ error: t("api.importBackupFailed") }));
      const exception = /** @type {Error & { requiresEmptyConfirmation?: boolean }} */ (
        new Error(serverMessage(error.error, t("api.importBackupFailed")))
      );
      exception.requiresEmptyConfirmation = error.requires_confirmation === true;
      throw exception;
    }
    return res.json();
  },

  /**
   * Returns the Google Drive connection status (no tokens).
   * @returns {Promise<ApiRecord>} Whether Drive is configured and connected, plus the backup folder and last backup result.
   */
  async getGoogleStatus() {
    const res = await send("/api/google/status");
    if (!res.ok) throw new Error(t("api.httpError", { status: res.status }));
    return res.json();
  },

  /**
   * Lists Drive folders the user can choose as the backup destination.
   * @param {string} [query] - Text the folder names must contain.
   * @returns {Promise<ApiRecord>} The matching folders.
   */
  async getGoogleFolders(query = "") {
    const res = await send(`/api/google/folders?q=${encodeURIComponent(query)}`);
    if (!res.ok) {
      const error = await res.json().catch(() => ({ error: t("api.listDriveFoldersFailed") }));
      throw new Error(serverMessage(error.error, t("api.listDriveFoldersFailed")));
    }
    return res.json();
  },

  /**
   * Returns a short-lived Drive token for the user-invoked Google Picker.
   * @returns {Promise<ApiRecord>} The access token for the Picker.
   */
  async getGooglePickerToken() {
    const res = await send("/api/google/picker-token", { cache: "no-store" });
    if (!res.ok) {
      const error = await res.json().catch(() => ({ error: t("api.openDrivePickerFailed") }));
      throw new Error(serverMessage(error.error, t("api.openDrivePickerFailed")));
    }
    return res.json();
  },

  /**
   * Saves the chosen Drive backup folder (empty id means Drive root).
   * @param {string} folderId - Drive folder id, or an empty string for the Drive root.
   * @param {string} folderName - Display name stored with the folder.
   * @returns {Promise<ApiRecord>} The updated Drive status.
   */
  async setGoogleFolder(folderId, folderName) {
    const res = await send("/api/google/folder", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ folder_id: folderId, folder_name: folderName }),
    });
    if (!res.ok) {
      const error = await res.json().catch(() => ({ error: t("api.saveDriveFolderFailed") }));
      throw new Error(serverMessage(error.error, t("api.saveDriveFolderFailed")));
    }
    return res.json();
  },

  /**
   * Revokes the Google Drive grant and signs out every session for the account.
   * @returns {Promise<ApiRecord>} The server confirmation.
   */
  async revokeGoogleDrive() {
    const res = await send("/api/google/revoke", { method: "POST" });
    if (!res.ok) throw new Error(t("api.httpError", { status: res.status }));
    return res.json();
  },

  /**
   * Returns the automatic Drive backup schedule and its last result.
   * @returns {Promise<any>} The saved schedule and the outcome of its last run.
   */
  async getBackupSchedule() {
    const res = await send("/api/google/backup-schedule", { cache: "no-store" });
    if (!res.ok) throw new Error(t("api.httpError", { status: res.status }));
    return res.json();
  },

  /**
   * Saves the automatic Drive backup schedule.
   * @param {ApiRecord} schedule - Frequency, weekday, time and time zone of the backup.
   * @returns {Promise<ApiRecord>} The saved schedule.
   */
  async saveBackupSchedule(schedule) {
    const res = await send("/api/google/backup-schedule", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(schedule),
    });
    if (!res.ok) {
      const error = await res.json().catch(() => ({ error: t("backupSchedule.saveFailed") }));
      throw new Error(serverMessage(error.error, t("backupSchedule.saveFailed")));
    }
    return res.json();
  },

  /**
   * Uploads a Drive backup immediately.
   * @returns {Promise<ApiRecord>} The updated Drive status with the new backup time.
   */
  async backupNowGoogle() {
    const res = await send("/api/google/backup", { method: "POST" });
    if (!res.ok) {
      const error = await res.json().catch(() => ({ error: t("api.driveBackupFailed") }));
      throw new Error(serverMessage(error.error, t("api.driveBackupFailed")));
    }
    return res.json();
  },

  /**
   * Lists the saved versions of the shared CV.
   * @returns {Promise<any>} The saved CV versions, as a list or as an object with a `versions` list.
   */
  async getCvVersions() {
    const res = await send("/api/cv/versions");
    if (!res.ok) throw new Error(t("api.httpError", { status: res.status }));
    return res.json();
  },

  /**
   * Uploads a new version of the shared CV.
   * @param {File} file - CV document chosen by the user.
   * @returns {Promise<ApiRecord>} The stored CV version.
   */
  async uploadCvVersion(file) {
    const form = new FormData();
    form.append("file", file);
    const res = await send("/api/cv/versions", { method: "POST", body: form });
    if (!res.ok) {
      const error = await res.json().catch(() => ({ error: t("api.uploadCvFailed") }));
      throw new Error(serverMessage(error.error, t("api.uploadCvFailed")));
    }
    return res.json();
  },

  /**
   * Downloads a saved CV version.
   * @param {string} id - CV version id.
   * @returns {Promise<Blob>} The CV file contents.
   */
  async downloadCvVersion(id) {
    const res = await send(`/api/cv/versions/${pathSegment(id)}/download`);
    if (!res.ok) throw new Error(t("api.httpError", { status: res.status }));
    return res.blob();
  },

  /**
   * Deletes an unassigned CV version.
   * @param {string} id - CV version id.
   * @returns {Promise<ApiRecord>} The server confirmation.
   */
  async deleteCvVersion(id) {
    const res = await send(`/api/cv/versions/${pathSegment(id)}`, { method: "DELETE" });
    if (!res.ok) {
      const error = await res.json().catch(() => ({ error: t("api.httpError", { status: res.status }) }));
      throw new Error(serverMessage(error.error, t("api.httpError", { status: res.status })));
    }
    return res.status === 204 ? { success: true } : res.json();
  },

  /**
   * Selects or clears the CV version associated with a job.
   * @param {string} jobId - Process that uses the CV.
   * @param {string|null} versionId - CV version to attach, or null to clear it.
   * @returns {Promise<ApiRecord>} The job's selected CV version.
   */
  async setJobCvVersion(jobId, versionId) {
    const res = await send(`/api/jobs/${pathSegment(jobId)}/cv-version`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ version_id: versionId }),
    });
    if (!res.ok) await throwResponseError(res, t("api.httpError", { status: res.status }));
    return res.json();
  },

  /**
   * Fetches job processes with optional status and search filters.
   * @param {string} [status] - Status to keep, or "all" for every status.
   * @param {string} [search] - Text to look for in the process fields.
   * @returns {Promise<ApiRecord[]>} The matching processes.
   */
  async getJobs(status = "all", search = "") {
    const params = new URLSearchParams();
    if (status && status !== "all") params.set("status", status);
    if (search && search.trim()) params.set("search", search.trim());

    const res = await send(`/api/jobs?${params.toString()}`);
    if (!res.ok) throw new Error(t("api.httpError", { status: res.status }));
    return res.json();
  },

  /**
   * Lists dated job-search periods and their assignment counts.
   * @returns {Promise<ApiRecord[]>} The saved search periods.
   */
  async getSearchPeriods() {
    const res = await send("/api/search-periods");
    if (!res.ok) throw new Error(t("api.httpError", { status: res.status }));
    return res.json();
  },

  /**
   * Creates a dated job-search period.
   * @param {ApiRecord} payload - Name, start date and optional end date.
   * @returns {Promise<ApiRecord>} The created period.
   */
  async createSearchPeriod(payload) {
    const res = await send("/api/search-periods", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const error = await res.json().catch(() => ({ error: t("api.createSearchPeriodFailed") }));
      throw new Error(serverMessage(error.error, t("api.createSearchPeriodFailed")));
    }
    return res.json();
  },

  /**
   * Updates a dated job-search period.
   * @param {string} id - Period id.
   * @param {ApiRecord} payload - Name, start date and optional end date.
   * @returns {Promise<ApiRecord>} The updated period.
   */
  async updateSearchPeriod(id, payload) {
    const res = await send(`/api/search-periods/${pathSegment(id)}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const error = await res.json().catch(() => ({ error: t("api.updateSearchPeriodFailed") }));
      throw new Error(serverMessage(error.error, t("api.updateSearchPeriodFailed")));
    }
    return res.json();
  },

  /**
   * Deletes a period and leaves its jobs unassigned.
   * @param {string} id - Period id.
   * @returns {Promise<ApiRecord>} The server confirmation.
   */
  async deleteSearchPeriod(id) {
    const res = await send(`/api/search-periods/${pathSegment(id)}`, { method: "DELETE" });
    if (!res.ok) {
      const error = await res.json().catch(() => ({ error: t("api.deleteSearchPeriodFailed") }));
      throw new Error(serverMessage(error.error, t("api.deleteSearchPeriodFailed")));
    }
    return res.json();
  },

  /**
   * Retrieves aggregate counts for filter tabs.
   * @returns {Promise<ApiRecord>} Number of processes per status, plus the total.
   */
  async getJobCounts() {
    const res = await send("/api/jobs/counts");
    if (!res.ok) throw new Error(t("api.httpError", { status: res.status }));
    return res.json();
  },

  /**
   * Fetches full composite job details by ID.
   * @param {string} id - Process id.
   * @returns {Promise<ApiRecord>} The process with its stages, questions and attachments.
   */
  async getJob(id) {
    const res = await send(`/api/jobs/${pathSegment(id)}`);
    if (!res.ok) throw new Error(t("api.httpError", { status: res.status }));
    const job = await res.json();
    for (const attachment of job.attachments || []) {
      attachment.download_url = `/api/attachments/${pathSegment(attachment.id)}/download`;
    }
    return job;
  },

  /**
   * Reads a posting link, or matches technologies in pasted text, without saving anything.
   * @param {ApiRecord} payload - Either `url` of the posting or the pasted `description` text.
   * @returns {Promise<ApiRecord>} The fields found in the posting.
   */
  async previewJobImport(payload) {
    const res = await send("/api/jobs/import-preview", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const body = await res.json().catch(() => ({}));
    if (res.ok) return body;
    throw Object.assign(new Error(serverMessage(body.error, t("api.importPostingFailed"))), {
      code: body.code,
      duplicate: body.duplicate,
    });
  },

  /**
   * Creates a new job process.
   * @param {ApiRecord} payload - The new process fields.
   * @returns {Promise<ApiRecord>} The created process.
   */
  async createJob(payload) {
    const res = await send("/api/jobs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ error: t("api.createFailed") }));
      throw new Error(serverMessage(err.error, t("api.createJobFailed")));
    }
    return res.json();
  },

  /**
   * Updates an existing job process.
   * @param {string} id - Process id.
   * @param {ApiRecord} payload - The fields to change.
   * @returns {Promise<ApiRecord>} The updated process.
   */
  async updateJob(id, payload) {
    const res = await send(`/api/jobs/${pathSegment(id)}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!res.ok) await throwResponseError(res, t("api.httpError", { status: res.status }));
    return res.json();
  },

  /**
   * Deletes a job process.
   * @param {string} id - Process id.
   * @returns {Promise<ApiRecord>} The server confirmation.
   */
  async deleteJob(id) {
    const res = await send(`/api/jobs/${pathSegment(id)}`, { method: "DELETE" });
    if (!res.ok) throw new Error(t("api.httpError", { status: res.status }));
    return res.json();
  },

  /**
   * Lists the shared technology catalog.
   * @returns {Promise<ApiRecord[]>} Every saved technology.
   */
  async getTechnologies() {
    const res = await send("/api/technologies");
    if (!res.ok) throw new Error(t("api.httpError", { status: res.status }));
    return res.json();
  },

  /**
   * Adds a technology to the shared catalog.
   * @param {ApiRecord} payload - The technology name and its aliases.
   * @returns {Promise<ApiRecord>} The created technology.
   */
  async createTechnology(payload) {
    const res = await send("/api/technologies", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const error = await res.json().catch(() => ({ error: t("api.createTechnologyFailed") }));
      throw new Error(serverMessage(error.error, t("api.createTechnologyFailed")));
    }
    return res.json();
  },

  /**
   * Updates a technology of the shared catalog.
   * @param {string} id - Technology id.
   * @param {ApiRecord} payload - The fields to change.
   * @returns {Promise<ApiRecord>} The updated technology.
   */
  async updateTechnology(id, payload) {
    const res = await send(`/api/technologies/${pathSegment(id)}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const error = await res.json().catch(() => ({ error: t("api.updateTechnologyFailed") }));
      throw new Error(serverMessage(error.error, t("api.updateTechnologyFailed")));
    }
    return res.json();
  },

  /**
   * Removes a technology from every process that uses it, keeping it in the catalog.
   * @param {string} id - Technology id.
   * @returns {Promise<ApiRecord>} How many assignments were removed, as `removed`.
   */
  async removeTechnologyAssignments(id) {
    const res = await send(`/api/technologies/${pathSegment(id)}/assignments`, { method: "DELETE" });
    if (!res.ok) throw new Error(t("api.httpError", { status: res.status }));
    return res.json();
  },

  /**
   * Deletes a technology from the shared catalog.
   * @param {string} id - Technology id.
   * @returns {Promise<ApiRecord>} The server confirmation.
   */
  async deleteTechnology(id) {
    const res = await send(`/api/technologies/${pathSegment(id)}`, { method: "DELETE" });
    if (!res.ok) {
      const error = await res.json().catch(() => ({ error: t("api.deleteTechnologyFailed") }));
      throw new Error(serverMessage(error.error, t("api.deleteTechnologyFailed")));
    }
    return res.json();
  },

  /**
   * Reorders selection processes cards in the grid.
   * @param {string[]} jobIds - Process ids in their new order.
   * @returns {Promise<ApiRecord>} The server confirmation.
   */
  async reorderJobs(jobIds) {
    const res = await send("/api/jobs/reorder", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ job_ids: jobIds }),
    });
    if (!res.ok) throw new Error(t("api.httpError", { status: res.status }));
    return res.json();
  },

  /**
   * Adds a new interview stage.
   * @param {ApiRecord} payload - The stage fields, including the process it belongs to.
   * @returns {Promise<ApiRecord>} The created stage.
   */
  async createStage(payload) {
    const res = await send("/api/stages", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!res.ok) throw new Error(t("api.httpError", { status: res.status }));
    return res.json();
  },

  /**
   * Updates a stage.
   * @param {string} id - Stage id.
   * @param {ApiRecord} payload - The fields to change.
   * @returns {Promise<ApiRecord>} The updated stage.
   */
  async updateStage(id, payload) {
    const res = await send(`/api/stages/${pathSegment(id)}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!res.ok) throw new Error(t("api.httpError", { status: res.status }));
    return res.json();
  },

  /**
   * Sets an interview stage as the current step in the process with 1 single click.
   * @param {string} stageId - Stage that becomes the current step.
   * @returns {Promise<ApiRecord>} The updated stage.
   */
  async setCurrentStage(stageId) {
    const res = await send(`/api/stages/${pathSegment(stageId)}/set-current`, {
      method: "PUT",
    });
    if (!res.ok) throw new Error(t("api.httpError", { status: res.status }));
    return res.json();
  },

  /**
   * Fetches all scheduled meetings or filters by date.
   * @param {string} [date] - Day to keep, as YYYY-MM-DD; every meeting when omitted.
   * @returns {Promise<ApiRecord[]>} The scheduled meetings.
   */
  async getMeetings(date = "") {
    const params = date ? `?date=${encodeURIComponent(date)}` : "";
    const res = await send(`/api/meetings${params}`);
    if (!res.ok) throw new Error(t("api.httpError", { status: res.status }));
    return res.json();
  },

  /**
   * Schedules or updates an interview meeting date and time.
   * @param {string} stageId - Stage that is being scheduled.
   * @param {ApiRecord} payload - The meeting date, time, link and type; null date and time clear the meeting.
   * @returns {Promise<ApiRecord>} The updated stage.
   */
  async scheduleMeeting(stageId, payload) {
    const res = await send(`/api/stages/${pathSegment(stageId)}/schedule`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!res.ok) throw new Error(t("api.httpError", { status: res.status }));
    return res.json();
  },

  /**
   * Deletes a stage.
   * @param {string} id - Stage id.
   * @returns {Promise<ApiRecord>} The server confirmation.
   */
  async deleteStage(id) {
    const res = await send(`/api/stages/${pathSegment(id)}`, { method: "DELETE" });
    if (!res.ok) throw new Error(t("api.httpError", { status: res.status }));
    return res.json();
  },

  /**
   * Reorders stages for a job.
   * @param {string} jobId - Process whose stages move.
   * @param {string[]} stageIds - Stage ids in their new order.
   * @returns {Promise<ApiRecord>} The server confirmation.
   */
  async reorderStages(jobId, stageIds) {
    const res = await send("/api/stages/reorder", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ job_id: jobId, stage_ids: stageIds }),
    });
    if (!res.ok) throw new Error(t("api.httpError", { status: res.status }));
    return res.json();
  },

  /**
   * Adds an interview question to a stage.
   * @param {ApiRecord} payload - The question text and the stage it belongs to.
   * @returns {Promise<ApiRecord>} The created question.
   */
  async createQuestion(payload) {
    const res = await send("/api/questions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!res.ok) await throwResponseError(res, t("api.httpError", { status: res.status }));
    return res.json();
  },

  /**
   * Reorders interview questions within a stage.
   * @param {string} stageId - Stage whose questions move.
   * @param {string[]} questionIds - Question ids in their new order.
   * @returns {Promise<ApiRecord>} The server confirmation.
   */
  async reorderQuestions(stageId, questionIds) {
    const res = await send("/api/questions/reorder", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ stage_id: stageId, question_ids: questionIds }),
    });
    if (!res.ok) throw new Error(t("api.httpError", { status: res.status }));
    return res.json();
  },

  /**
   * Updates an interview question.
   * @param {string} id - Question id.
   * @param {ApiRecord} payload - The fields to change.
   * @returns {Promise<ApiRecord>} The updated question.
   */
  async updateQuestion(id, payload) {
    const res = await send(`/api/questions/${pathSegment(id)}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!res.ok) await throwResponseError(res, t("api.httpError", { status: res.status }));
    return res.json();
  },

  /**
   * Deletes an interview question.
   * @param {string} id - Question id.
   * @returns {Promise<ApiRecord>} The server confirmation.
   */
  async deleteQuestion(id) {
    const res = await send(`/api/questions/${pathSegment(id)}`, { method: "DELETE" });
    if (!res.ok) throw new Error(t("api.httpError", { status: res.status }));
    return res.json();
  },

  /**
   * Uploads a file attachment.
   * @param {FormData} formData - The `file`, the `job_id` it belongs to, and optionally a `stage_id`.
   * @returns {Promise<ApiRecord>} The stored attachment.
   */
  async uploadAttachment(formData) {
    const res = await send("/api/attachments", {
      method: "POST",
      body: formData,
    });
    if (!res.ok) throw new Error(t("api.httpError", { status: res.status }));
    return res.json();
  },

  /**
   * Deletes an attachment.
   * @param {string} id - Attachment id.
   * @returns {Promise<ApiRecord>} The server confirmation.
   */
  async deleteAttachment(id) {
    const res = await send(`/api/attachments/${pathSegment(id)}`, { method: "DELETE" });
    if (!res.ok) throw new Error(t("api.httpError", { status: res.status }));
    return res.json();
  },
};

let activeApi = /** @type {Partial<Api>} */ (backendApi);

/**
 * Selects the browser-side implementation before app components are loaded.
 * @param {Partial<Api>} adapter - The client that handles every later API call, such as the demo store.
 */
export function useApiAdapter(adapter) {
  activeApi = adapter;
}

/** @typedef {typeof backendApi} Api The browser API client: one method per backend or demo operation. */

/** Dispatches API calls to the currently selected backend or demo adapter. */
export const api = /** @type {Api} */ (
  new Proxy(
    {},
    {
      get(_target, property) {
        return activeApi[property];
      },
    },
  )
);
