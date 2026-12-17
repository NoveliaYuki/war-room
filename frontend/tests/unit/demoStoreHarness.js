/**
 * @fileoverview Shared setup for the browser demo store tests: a fixed clock, settled browser storage and
 * small record builders. The store keeps its state in module variables, so every test loads a fresh copy.
 */
import { vi } from "vitest";

/** Browser storage keys the demo store reads and writes. */
export const KEYS = {
  jobs: "war-room-demo-data-v13",
  technologies: "war-room-demo-technologies-v1",
  scheduleDate: "war-room-demo-schedule-date",
  seedVersion: "war-room-demo-seed-version",
  cvVersions: "war-room-demo-cv-versions-v1",
  nextCvVersion: "war-room-demo-next-cv-version-v1",
  periods: "war-room-demo-search-periods-v1",
  periodSeed: "war-room-demo-search-period-seed-v1",
  logos: "war-room-demo-company-logos-v1",
};

/** The fixed local time every test starts at. */
export const NOW = new Date(2027, 2, 15, 12, 0, 0);
/** The same moment in whole seconds, the unit the store saves. */
export const NOW_SECONDS = Math.floor(NOW.getTime() / 1000);
/** Seconds in one day. */
export const DAY = 24 * 60 * 60;

/**
 * Formats a date as its local calendar day.
 * @param {Date} date - Date to format.
 * @returns {string} A YYYY-MM-DD string.
 */
export function localDay(date) {
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-");
}

/** Today's calendar day at the fixed time. */
export const TODAY = localDay(NOW);

/**
 * Freezes the date and the daily timer so a test controls the passage of time.
 * @param {Date} [now] - Moment to freeze at.
 */
export function freezeClock(now = NOW) {
  vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
  vi.setSystemTime(now);
}

/**
 * Builds a minimal saved job that is not one of the bundled samples.
 * @param {Record<string, any>} [overrides] - Fields to replace.
 * @returns {Record<string, any>} A saved job record.
 */
export function makeJob(overrides = {}) {
  return {
    id: "job-1",
    company_name: "Acme",
    position_title: "Engineer",
    status: "waiting",
    order_index: 0,
    keyword_note: "",
    description: "",
    company_overview: "",
    salary_type: "unknown",
    created_at: NOW_SECONDS,
    status_changed_at: NOW_SECONDS,
    updated_at: NOW_SECONDS,
    last_activity_at: NOW_SECONDS,
    history: [],
    stages: [],
    attachments: [],
    interviewers: [],
    technologies: [],
    ...overrides,
  };
}

/**
 * Builds a minimal interview stage.
 * @param {string} id - Stage ID.
 * @param {Record<string, any>} [overrides] - Fields to replace.
 * @returns {Record<string, any>} A saved stage record.
 */
export function makeStage(id, overrides = {}) {
  return {
    id,
    job_id: "job-1",
    order_index: 0,
    stage_type: "HR",
    custom_title: null,
    description: "",
    status: "pending",
    meeting_date: null,
    meeting_time: null,
    meeting_url: null,
    meeting_type: "video",
    notes: "",
    recruiter_name: null,
    recruiter_contact: null,
    recruiter_agency: null,
    interviewers: [],
    questions: [],
    ...overrides,
  };
}

/**
 * Saves records in browser storage as an up-to-date board, so loading skips every migration.
 * @param {{ jobs?: Array<Record<string, any>>, periods?: Array<Record<string, any>>, technologies?: Array<Record<string, any>> }} [data] - Records to save.
 */
export function seedSettledStorage({ jobs = [], periods = [], technologies = [] } = {}) {
  window.localStorage.setItem(KEYS.jobs, JSON.stringify(jobs));
  window.localStorage.setItem(KEYS.periods, JSON.stringify(periods));
  window.localStorage.setItem(KEYS.technologies, JSON.stringify(technologies));
  window.localStorage.setItem(KEYS.scheduleDate, TODAY);
  window.localStorage.setItem(KEYS.seedVersion, "8");
  window.localStorage.setItem(KEYS.periodSeed, "3");
}

/**
 * Reads and parses one browser storage entry.
 * @param {string} key - Storage key.
 * @returns {any} The parsed value.
 */
export function readStored(key) {
  return JSON.parse(window.localStorage.getItem(key));
}

/**
 * Loads a fresh copy of the demo store.
 * @returns {Promise<typeof import("../../demo/demoStore.js")>} The store module.
 */
export async function loadStore() {
  return import("../../demo/demoStore.js");
}

/**
 * Makes browser storage reads or writes throw, as in a private window with storage blocked.
 * @param {{ reads?: boolean, writes?: boolean }} blocked - Which operations fail.
 * @returns {() => void} Restores the working storage.
 */
export function breakStorage({ reads = false, writes = false }) {
  const spies = [];
  if (reads)
    spies.push(
      vi.spyOn(window.localStorage, "getItem").mockImplementation(() => {
        throw new Error("storage blocked");
      }),
    );
  if (writes)
    spies.push(
      vi.spyOn(window.localStorage, "setItem").mockImplementation(() => {
        throw new Error("storage full");
      }),
    );
  return () => spies.forEach((spy) => spy.mockRestore());
}
