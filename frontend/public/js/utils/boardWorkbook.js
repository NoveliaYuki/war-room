/**
 * @fileoverview Builds the board export: an Excel workbook with one sheet of processes, under
 * numbered group headers, and one sheet of interview questions. Headers and stored values
 * (status, work arrangement, employment type, default stage titles) use the selected language;
 * text the user entered is exported as written.
 */

import { t } from "../i18n.js";
import {
  arrangementLabel,
  companyText,
  employmentTypeLabel,
  stageName,
  stageTitleLabel,
  stageTypeLabel,
  statusLabel,
} from "./labels.js";
import { markdownToText } from "./markdownText.js";
import { buildWorkbook, columnName, dateSerial, sheetName } from "./xlsx.js";

/** MIME type of an .xlsx workbook. */
export const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/**
 * Returns a local calendar date as YYYY-MM-DD.
 * @param {Date} date - The date to format.
 * @returns {string} The date's local year, month, and day.
 */
function isoDate(date) {
  const pad = (value) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/**
 * Converts Unix seconds to the serial number of its local calendar date, or null when unset.
 * @param {number | string | null | undefined} seconds - Unix timestamp in seconds; 0 and missing values count as unset.
 * @returns {number | null} The spreadsheet date serial, or null.
 */
function timestampSerial(seconds) {
  const value = Number(seconds);
  if (!seconds || !Number.isFinite(value)) return null;
  const date = new Date(value * 1000);
  return dateSerial(date.getFullYear(), date.getMonth() + 1, date.getDate());
}

/**
 * Converts a stored YYYY-MM-DD date to a serial number; any other value is kept as text.
 * @param {unknown} value - A stored date, or anything else saved in the field.
 * @returns {unknown} The spreadsheet date serial for a YYYY-MM-DD date, otherwise the value as it was.
 */
function calendarSerial(value) {
  const parts = String(value ?? "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return parts ? dateSerial(Number(parts[1]), Number(parts[2]), Number(parts[3])) : value;
}

/**
 * Translates a flag to the workbook's Yes or No text.
 * @param {unknown} value - Any truthy or falsy value.
 * @returns {string} The translated "Yes" or "No".
 */
function yesNo(value) {
  return t(value ? "workbook.yes" : "workbook.no");
}

/**
 * Returns the translated name of a job's current stage.
 * @param {ApiRecord} job - The job.
 * @returns {string} The stage name in the selected language, or "" when the job has no current stage.
 */
function currentStage(job) {
  if (!job.current_stage_title) return "";
  return job.current_stage_title_is_type
    ? stageTypeLabel(job.current_stage_title)
    : stageTitleLabel(job.current_stage_title);
}

/**
 * @typedef {object} SheetColumn
 * @property {string} key - The i18n key of the column header.
 * @property {import("./xlsx.js").CellSpec["kind"]} kind - How the column's cells are written and styled.
 * @property {number} width - Column width in characters.
 * @property {(...args: any[]) => unknown} value - Returns the cell value for a row.
 */

/**
 * Creates one sheet column description.
 * @param {string} key - The i18n key of the column header.
 * @param {SheetColumn["kind"]} kind - How the column's cells are written and styled.
 * @param {number} width - Column width in characters.
 * @param {SheetColumn["value"]} value - Returns the cell value for a row.
 * @returns {SheetColumn} The column.
 */
const column = (key, kind, width, value) => ({ key, kind, width, value });

// Each group spans its columns in order; together they cover columns A to Z.
/** @type {[string, SheetColumn[]][]} */
const BOARD_GROUPS = [
  [
    "workbook.group.job",
    [
      column("workbook.company", "text", 24, (job) => companyText(job.company_name)),
      column("workbook.role", "text", 28, (job) => job.position_title),
      column("workbook.description", "wrap", 70, (job) => markdownToText(job.company_overview)),
      column("workbook.employmentType", "text", 18, (job) => employmentTypeLabel(job.employment_type)),
      column("workbook.workArrangement", "text", 16, (job) => arrangementLabel(job.work_arrangement)),
      column("workbook.salaryMin", "number", 16, (job) => job.salary_min),
      column("workbook.salaryMax", "number", 16, (job) => job.salary_max),
      column("workbook.currency", "text", 10, (job) => job.salary_currency),
      column("workbook.expectedSalary", "wrap", 22, (job) => job.expected_salary),
      column("workbook.technologies", "wrap", 28, (job) =>
        (job.technologies || []).map((technology) => technology.name).join("; "),
      ),
      column("workbook.jobPostLink", "text", 40, (job) => job.job_post_url),
    ],
  ],
  [
    "workbook.group.process",
    [
      column("workbook.status", "text", 12, (job) => statusLabel(job.status)),
      column("workbook.currentStage", "text", 24, currentStage),
      column("workbook.searchPeriod", "text", 20, (job, periods) => periods.get(job.search_period_id)),
      column("workbook.createdDate", "date", 12, (job) => timestampSerial(job.created_at)),
      column("workbook.statusChangedDate", "date", 14, (job) => timestampSerial(job.status_changed_at)),
      column("workbook.updatedDate", "date", 14, (job) => timestampSerial(job.updated_at)),
    ],
  ],
  [
    "workbook.group.application",
    [
      column("workbook.cvVersion", "number", 10, (job) => job.selected_cv_version?.version_number),
      column("workbook.cvFile", "text", 24, (job) => job.selected_cv_version?.original_name),
      column("workbook.cvSentDate", "date", 14, (job) => calendarSerial(job.application_sent_date)),
      column("workbook.applicationLink", "text", 40, (job) => job.application_url),
      column("workbook.referral", "text", 12, (job) => yesNo(job.is_referral)),
    ],
  ],
  [
    "workbook.group.recruiter",
    [
      column("workbook.recruiterName", "text", 22, (job) => job.recruiter_name),
      column("workbook.recruiterAgency", "text", 22, (job) => job.recruiter_agency),
      column("workbook.recruiterContact", "wrap", 28, (job) => job.recruiter_contact),
      column("workbook.recruiterContactDate", "date", 14, (job) => calendarSerial(job.recruiter_first_contact_date)),
    ],
  ],
];

/**
 * Board sheet columns in order: the grouped columns A to Z, then a hidden Process ID that lets an
 * edited sheet be matched back to its processes. Each has an i18n key, a cell kind, a width, and
 * value(job, periodNames), which returns what the export writes.
 */
export const BOARD_COLUMNS = Object.freeze([
  ...BOARD_GROUPS.flatMap(([, columns]) => columns),
  { ...column("workbook.processId", "text", 38, (job) => job.id), hidden: true },
]);

/**
 * Interview questions sheet columns in order, ending with hidden process, stage, and question IDs.
 * Each value({job, stage, question}) returns what the export writes.
 */
export const QUESTION_COLUMNS = Object.freeze([
  column("workbook.company", "text", 24, ({ job }) => companyText(job.company_name)),
  column("workbook.role", "text", 28, ({ job }) => job.position_title),
  column("workbook.stage", "text", 24, ({ stage }) => stageName(stage)),
  column("workbook.question", "wrap", 50, ({ question }) => question.question),
  column("workbook.answerNotes", "wrap", 60, ({ question }) => question.answer_notes),
  column("workbook.asked", "text", 12, ({ question }) => yesNo(question.is_asked)),
  { ...column("workbook.processId", "text", 38, ({ job }) => job.id), hidden: true },
  { ...column("workbook.stageId", "text", 38, ({ stage }) => stage.id), hidden: true },
  { ...column("workbook.questionId", "text", 38, ({ question }) => question.id), hidden: true },
]);

/**
 * Wraps a column title as a header cell.
 * @param {string} value - The column title.
 * @returns {{ kind: "header", value: string }} The cell.
 */
const headerCell = (value) => ({ kind: "header", value });

/**
 * Returns the numbered group header row and the merged range of each group.
 * @returns {{ cells: import("./xlsx.js").CellSpec[], merges: string[] }} The header cells, one per column, and the
 *   range each group spans, such as "A1:K1".
 */
function groupHeaders() {
  const cells = [];
  const merges = [];
  BOARD_GROUPS.forEach(([key, columns], index) => {
    const start = cells.length;
    cells.push(
      { kind: "group", value: `${index + 1} ${t(key)}` },
      ...columns.slice(1).map(() => ({ kind: "group", value: "" })),
    );
    merges.push(`${columnName(start)}1:${columnName(cells.length - 1)}1`);
  });
  return { cells, merges };
}

/**
 * Returns the board's column headers in the active language, in {@link BOARD_COLUMNS} order:
 * numbered within their groups, then the unnumbered Process ID.
 *
 * @returns {string[]} The headers.
 */
export function boardColumnTitles() {
  const grouped = BOARD_GROUPS.flatMap(([, columns], group) =>
    columns.map((item, index) => `${group + 1}.${index + 1} ${t(item.key)}`),
  );
  return [...grouped, t("workbook.processId")];
}

/**
 * Returns the interview questions sheet's column headers in the active language, in {@link QUESTION_COLUMNS} order.
 *
 * @returns {string[]} The headers.
 */
export function questionColumnTitles() {
  return QUESTION_COLUMNS.map((item) => t(item.key));
}

/**
 * Lays out the board sheet: numbered, merged group headers, numbered column headers, one row per job,
 * and a hidden Process ID column after the groups.
 *
 * @param {ApiRecord[]} jobs - Job processes, in the order to export.
 * @param {ApiRecord[]} [searchPeriods=[]] - Search periods, used to name each job's period.
 * @returns {import("./xlsx.js").WorksheetSpec} The sheet.
 */
export function boardSheet(jobs, searchPeriods = []) {
  const periods = new Map(searchPeriods.map((period) => [period.id, period.name]));
  const groups = groupHeaders();
  const rows = jobs.map((job) => BOARD_COLUMNS.map(({ kind, value }) => ({ kind, value: value(job, periods) })));
  return {
    name: sheetName(t("workbook.sheetBoard")),
    columns: BOARD_COLUMNS,
    rows: [groups.cells, boardColumnTitles().map(headerCell), ...rows],
    merges: groups.merges,
    frozenRows: 2,
    filterRow: 2,
  };
}

/**
 * Compares two records by their saved position, for use with `sort`.
 * @param {ApiRecord} left - First record.
 * @param {ApiRecord} right - Second record.
 * @returns {number} Negative when the left record comes first, positive when it comes second.
 */
function byOrder(left, right) {
  return (left.order_index ?? 0) - (right.order_index ?? 0);
}

/**
 * Lists every question as its job, stage, and question, in job, stage, then question order.
 * @param {ApiRecord[]} jobs - Job processes, in the order to export.
 * @param {Map<string, ApiRecord[]>} stagesByJob - Each job's stages, with their questions, by job ID.
 * @returns {{ job: ApiRecord, stage: ApiRecord, question: ApiRecord }[]} One entry per question.
 */
function questionEntries(jobs, stagesByJob) {
  return jobs.flatMap((job) =>
    [...(stagesByJob.get(job.id) || [])]
      .sort(byOrder)
      .flatMap((stage) => [...(stage.questions || [])].sort(byOrder).map((question) => ({ job, stage, question }))),
  );
}

/**
 * Lays out the interview questions sheet: one row per question, with hidden job, stage, and question IDs.
 *
 * @param {ApiRecord[]} jobs - Job processes, in the order to export.
 * @param {Map<string, ApiRecord[]>} stagesByJob - Each job's stages, with their questions, by job ID.
 * @returns {import("./xlsx.js").WorksheetSpec} The sheet.
 */
export function questionsSheet(jobs, stagesByJob) {
  const rows = questionEntries(jobs, stagesByJob).map((entry) =>
    QUESTION_COLUMNS.map(({ kind, value }) => ({ kind, value: value(entry) })),
  );
  return {
    name: sheetName(t("workbook.sheetQuestions")),
    columns: QUESTION_COLUMNS,
    rows: [questionColumnTitles().map(headerCell), ...rows],
    frozenRows: 1,
    filterRow: 1,
  };
}

/**
 * Revokes attachment links created in this browser, which the browser demo adds and the export never uses.
 * @param {ApiRecord} job - A loaded job with its attachments.
 */
function releaseAttachmentUrls(job) {
  for (const attachment of job.attachments || []) {
    if (String(attachment.download_url || "").startsWith("blob:")) URL.revokeObjectURL(attachment.download_url);
  }
}

/**
 * Loads each job's stages and questions, a few jobs at a time.
 *
 * @param {ApiRecord[]} jobs - Jobs to load.
 * @param {(id: string) => Promise<ApiRecord>} loadJob - Returns a job with its stages.
 * @param {number} [concurrency=4] - Most requests in flight at once.
 * @returns {Promise<Map<string, ApiRecord[]>>} Each job's stages by job ID.
 */
export async function loadJobStages(jobs, loadJob, concurrency = 4) {
  const stages = new Map();
  let next = 0;
  const worker = async () => {
    while (next < jobs.length) {
      const job = jobs[next];
      next += 1;
      const loaded = await loadJob(job.id);
      releaseAttachmentUrls(loaded);
      stages.set(job.id, loaded.stages || []);
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, jobs.length) }, worker));
  return stages;
}

/**
 * Builds the board workbook: a board sheet and an interview questions sheet.
 *
 * @param {ApiRecord[]} jobs - Job processes, in the order to export.
 * @param {ApiRecord[]} searchPeriods - Search periods, used to name each job's period.
 * @param {Map<string, ApiRecord[]>} stagesByJob - Each job's stages, with their questions, by job ID.
 * @param {Date} [date=new Date()] - Export time.
 * @returns {Uint8Array} The .xlsx file.
 */
export function buildBoardWorkbook(jobs, searchPeriods, stagesByJob, date = new Date()) {
  return buildWorkbook([boardSheet(jobs, searchPeriods), questionsSheet(jobs, stagesByJob)], date);
}

/**
 * Names the export after the local date, e.g. war-room-board-2026-11-13.xlsx.
 *
 * @param {Date} [date=new Date()] - Export date.
 * @returns {string} The download filename.
 */
export function boardWorkbookFilename(date = new Date()) {
  return `war-room-board-${isoDate(date)}.xlsx`;
}
