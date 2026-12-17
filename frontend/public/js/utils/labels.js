/**
 * @fileoverview Translated display labels for stored enum values.
 * The stored values stay in English; only what the user sees is translated.
 */

import { t } from "../i18n.js";

const ARRANGEMENT_KEYS = { remote: "arrangement.remote", hybrid: "arrangement.hybrid", on_site: "arrangement.onSite" };
const EMPLOYMENT_TYPE_KEYS = {
  permanent: "employment.permanent",
  b2b: "employment.b2b",
  permanent_b2b: "employment.permanentB2b",
};
const STATUS_KEYS = {
  waiting: "status.waiting",
  ongoing: "status.ongoing",
  accepted: "status.accepted",
  rejected: "status.rejected",
};
const STAGE_TYPE_KEYS = {
  HR: "stageType.hr",
  Technical: "stageType.technical",
  Cultural: "stageType.cultural",
  "Offer & Decision": "stageType.offerDecision",
};
// The API and the demo store record these English history entries.
const HISTORY_ACTION_KEYS = {
  created: "history.created",
  "changed company": "history.changedCompany",
  "changed role": "history.changedRole",
  "changed role highlights": "history.changedRoleHighlights",
  "changed job description": "history.changedJobDescription",
  "changed company and role overview": "history.changedOverview",
  "changed tech stack": "history.changedTechStack",
};
const HISTORY_STATUS_KEYS = {
  waiting: "history.movedToWaiting",
  ongoing: "history.movedToOngoing",
  accepted: "history.movedToApproved",
  rejected: "history.movedToRejected",
};
const MEETING_FORMAT_KEYS = { phone: "meeting.phoneCall", onsite: "meeting.onSite", video: "meeting.videoCall" };
// The API stores these English titles and descriptions on the default stages it creates.
const DEFAULT_STAGE_TITLE_KEYS = {
  "Recruiter Screen": "stageDefault.hrTitle",
  "Technical Evaluation": "stageDefault.technicalTitle",
  "Team & Leadership Alignment": "stageDefault.culturalTitle",
  "Offer & Decision": "stageType.offerDecision",
};
const DEFAULT_STAGE_DESCRIPTION_KEYS = {
  "Initial culture fit, role overview, and expectations alignment.": "stageDefault.hrDescription",
  "System architecture, coding, or take-home review.": "stageDefault.technicalDescription",
  "Discussion with cross-functional peers and leadership.": "stageDefault.culturalDescription",
  "Compensation proposal, equity review, and final agreement.": "stageDefault.offerDecisionDescription",
};

/** Message keys of the stored statuses, work arrangements, and employment types, for reading labels back. */
export const LABEL_KEYS = Object.freeze({
  status: STATUS_KEYS,
  workArrangement: ARRANGEMENT_KEYS,
  employmentType: EMPLOYMENT_TYPE_KEYS,
});

/**
 * Translates a stored value through a table of message keys.
 * @param {Record<string, string>} keys - Message keys by stored value.
 * @param {string} value - The stored value to translate.
 * @param {string} fallback - Returned when the table has no entry for the value.
 * @returns {string} The translated label, or the fallback.
 */
function lookup(keys, value, fallback) {
  return Object.hasOwn(keys, value) ? t(keys[value]) : fallback;
}

/**
 * Returns the label for a work arrangement, or "" when it is not set.
 * @param {string} value - Stored work arrangement: "remote", "hybrid", or "on_site".
 * @returns {string} The label in the selected language.
 */
export function arrangementLabel(value) {
  return lookup(ARRANGEMENT_KEYS, value, "");
}

/**
 * Returns the label for an employment type, or "" when it is not set.
 * @param {string} value - Stored employment type: "permanent", "b2b", or "permanent_b2b".
 * @returns {string} The label in the selected language.
 */
export function employmentTypeLabel(value) {
  return lookup(EMPLOYMENT_TYPE_KEYS, value, "");
}

/**
 * Returns the label for a process status, falling back to the stored value.
 * @param {string} status - Stored status: "waiting", "ongoing", "accepted", or "rejected".
 * @returns {string} The label in the selected language.
 */
export function statusLabel(status) {
  return lookup(STATUS_KEYS, status, String(status ?? ""));
}

/**
 * Returns the label for a stage type, falling back to the stored value.
 * @param {string} type - Stored stage type, such as "HR" or "Technical".
 * @returns {string} The label in the selected language.
 */
export function stageTypeLabel(type) {
  return lookup(STAGE_TYPE_KEYS, type, String(type ?? ""));
}

/**
 * Returns a stage's custom title, or its translated type when it has none.
 * @param {ApiRecord} stage - The interview stage.
 * @returns {string} The name to show for the stage.
 */
export function stageName(stage) {
  return stage.custom_title ? stageTitleLabel(stage.custom_title) : stageTypeLabel(stage.stage_type);
}

/**
 * Returns a stage title, translating a default stage title and keeping any other title as written.
 * @param {string} title - Stored stage title.
 * @returns {string} The translated title for a default stage title, otherwise the title unchanged.
 */
export function stageTitleLabel(title) {
  return lookup(DEFAULT_STAGE_TITLE_KEYS, title, title);
}

/**
 * Returns a stage description, translating the description of a default stage and keeping any other as written.
 * @param {string} description - Stored stage description.
 * @returns {string} The translated description for a default stage, otherwise the description unchanged.
 */
export function stageDescriptionText(description) {
  return lookup(DEFAULT_STAGE_DESCRIPTION_KEYS, description, description);
}

/**
 * Returns a card history entry in the selected language; unrecognized entries are shown as saved.
 * @param {string} action - Stored history entry, such as "created" or "moved to ongoing".
 * @returns {string} The translated entry, or the entry as saved when it is not recognized.
 */
export function historyActionLabel(action) {
  const text = String(action);
  if (!text.startsWith("moved to ")) return lookup(HISTORY_ACTION_KEYS, text, text);
  const status = text.slice("moved to ".length);
  return lookup(HISTORY_STATUS_KEYS, status, t("history.movedTo", { status }));
}

/**
 * Returns the label for a meeting format; unknown formats read as video calls.
 * @param {string} type - Stored meeting format: "phone", "onsite", or "video".
 * @returns {string} The label in the selected language.
 */
export function meetingFormatLabel(type) {
  return lookup(MEETING_FORMAT_KEYS, type, t(MEETING_FORMAT_KEYS.video));
}

// The API stores an undisclosed company as this English placeholder.
const UNDISCLOSED_COMPANY = "unknown";

/**
 * Returns whether a stored company name is the placeholder for an undisclosed company.
 * @param {unknown} name - Stored company name.
 * @returns {boolean} True for the placeholder, in any letter case.
 */
export function isUndisclosedCompany(name) {
  return (
    String(name ?? "")
      .trim()
      .toLowerCase() === UNDISCLOSED_COMPANY
  );
}

/**
 * Returns a company name to show in text, translating the undisclosed placeholder.
 * @param {string} name - Stored company name.
 * @returns {string} The name, or the translated "unknown company" text.
 */
export function companyText(name) {
  return isUndisclosedCompany(name) ? t("company.unknown") : name;
}

/**
 * Returns the value an edit field starts with; the undisclosed placeholder starts empty.
 * @param {string} name - Stored company name.
 * @returns {string} The name, or "" for the placeholder.
 */
export function editableCompanyName(name) {
  return isUndisclosedCompany(name) ? "" : name;
}
