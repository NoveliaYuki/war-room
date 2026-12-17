/**
 * @fileoverview Decides which saved processes match the board's filter controls.
 */

/**
 * Filters saved processes using every selected filter category.
 * @param {ApiRecord[]} jobs - Saved processes to filter.
 * @param {ApiRecord} filters - Selected filters: arrangements, statuses, search period, referral, expected salary query,
 *   posted salary bounds, currency, and technology IDs. An empty category matches every process.
 * @returns {ApiRecord[]} The processes that match all of the selected filters, in their original order.
 */
export function filterJobs(jobs, filters) {
  return jobs.filter(
    (job) =>
      matchesArrangement(job, filters) &&
      matchesStatuses(job, filters.statuses) &&
      matchesSearchPeriod(job, filters.searchPeriod) &&
      matchesReferral(job, filters.referral) &&
      matchesExpectedSalary(job, filters.expectedSalaryQuery) &&
      matchesSalaryRange(job.salary_min, job.salary_max, filters.postedSalaryMin, filters.postedSalaryMax) &&
      (!filters.currency || job.salary_currency === filters.currency) &&
      matchesTechnologies(job, filters.technologies),
  );
}

/**
 * Tells whether a process has one of the selected statuses.
 * @param {ApiRecord} job - The process to test.
 * @param {string[]} [statuses] - Selected statuses; none selected matches every process.
 * @returns {boolean} Whether the process passes the status filter.
 */
function matchesStatuses(job, statuses = []) {
  return !statuses.length || statuses.includes(job.status);
}

/**
 * Tells whether a process belongs to the selected search period.
 * @param {ApiRecord} job - The process to test.
 * @param {string} [searchPeriod] - A search period ID, "unassigned" for processes without one, or "all" (or empty) for any.
 * @returns {boolean} Whether the process passes the search period filter.
 */
function matchesSearchPeriod(job, searchPeriod) {
  if (!searchPeriod || searchPeriod === "all") return true;
  if (searchPeriod === "unassigned") return !job.search_period_id;
  return job.search_period_id === searchPeriod;
}

/**
 * Tells whether a process has one of the selected work arrangements.
 * @param {ApiRecord} job - The process to test.
 * @param {ApiRecord} filters - The selected filters; only `arrangements` is read.
 * @returns {boolean} Whether the process passes the work arrangement filter.
 */
function matchesArrangement(job, filters) {
  return !filters.arrangements.length || filters.arrangements.includes(job.work_arrangement);
}

/**
 * Tells whether a process matches the referral filter.
 * @param {ApiRecord} job - The process to test.
 * @param {string} [referral] - "yes" for referred processes, any other value for the rest, or empty for all.
 * @returns {boolean} Whether the process passes the referral filter.
 */
function matchesReferral(job, referral) {
  return !referral || job.is_referral === (referral === "yes");
}

/**
 * Tells whether a process's expected salary text contains the query, ignoring case.
 * @param {ApiRecord} job - The process to test.
 * @param {string} [query] - Text to look for; empty matches every process.
 * @returns {boolean} Whether the process passes the expected salary filter.
 */
function matchesExpectedSalary(job, query) {
  return !query || (job.expected_salary || "").toLocaleLowerCase().includes(query.toLocaleLowerCase());
}

/**
 * Tells whether a process uses every selected technology.
 * @param {ApiRecord} job - The process to test.
 * @param {string[]} selectedIDs - Technology IDs that must all be present; none matches every process.
 * @returns {boolean} Whether the process passes the technology filter.
 */
function matchesTechnologies(job, selectedIDs) {
  const jobIDs = new Set((job.technologies || []).map((technology) => technology.id));
  return selectedIDs.every((id) => jobIDs.has(id));
}

/**
 * Tells whether a process's posted salary range overlaps the requested range.
 * @param {number | null} minimum - Lower bound of the posted range, or null when not posted.
 * @param {number | null} maximum - Upper bound of the posted range, or null when not posted.
 * @param {number | null} requestedMin - Lowest salary the user wants, or null for no lower limit.
 * @param {number | null} requestedMax - Highest salary the user wants, or null for no upper limit.
 * @returns {boolean} True when no range is requested or the ranges overlap; false when a range is requested and
 *   nothing is posted or the ranges do not overlap.
 */
function matchesSalaryRange(minimum, maximum, requestedMin, requestedMax) {
  if (requestedMin === null && requestedMax === null) return true;
  if (minimum === null && maximum === null) return false;
  const lowest = minimum ?? maximum;
  const highest = maximum ?? minimum;
  return (requestedMin === null || highest >= requestedMin) && (requestedMax === null || lowest <= requestedMax);
}
