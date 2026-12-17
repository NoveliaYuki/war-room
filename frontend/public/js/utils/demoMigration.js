/**
 * @fileoverview Migrates a demo job saved by an earlier version of the demo to the current sample employer.
 */

/**
 * Copies the sample company's identifying and salary fields onto a saved demo job.
 * @param {ApiRecord} job - The saved demo job, changed in place.
 * @param {ApiRecord} updatedSeed - The current sample job that supplies the new values.
 */
function updateSeedFields(job, updatedSeed) {
  for (const field of [
    "company_name",
    "avatar_seed",
    "company_domain",
    "job_post_url",
    "application_url",
    "salary_min",
    "salary_max",
    "salary_type",
    "salary_currency",
    "work_arrangement",
    "employment_type",
    "is_referral",
  ]) {
    job[field] = updatedSeed[field];
  }
  if (
    job.keyword_note === "Multi-tenant HR workflows • Go services • Platform reliability and collaborative delivery" ||
    job.keyword_note === "Azure developer platform • Go services • Reliability engineering at global scale"
  ) {
    job.keyword_note = updatedSeed.keyword_note;
  }
}

/**
 * Swaps the retired company name and keyword in a saved demo job's free-text fields.
 * @param {ApiRecord} job - The saved demo job, changed in place.
 * @param {ApiRecord} updatedSeed - The current sample job that supplies the new company name and keyword.
 * @param {string} oldCompany - The retired company name to replace.
 */
function updateJobText(job, updatedSeed, oldCompany) {
  for (const field of ["description", "company_overview"]) {
    if (typeof job[field] === "string") job[field] = job[field].replaceAll(oldCompany, updatedSeed.company_name);
  }
  const oldKeyword = oldCompany === "Factorial" ? "multi-tenant hr workflows" : "azure developer platform";
  const newKeyword = updatedSeed.keyword_note.split(" • ")[0].toLowerCase();
  for (const field of ["interview_notes", "reasons_to_change", "experience_notes"]) {
    if (typeof job[field] === "string") job[field] = job[field].replaceAll(oldKeyword, newKeyword);
  }
}

/**
 * Swaps the retired company name in a saved demo job's stage descriptions and recruiter agency.
 * @param {ApiRecord} job - The saved demo job, changed in place.
 * @param {string} oldCompany - The retired company name to replace.
 * @param {string} newCompany - The company name that replaces it.
 */
function updateStageText(job, oldCompany, newCompany) {
  for (const stage of job.stages || []) {
    if (typeof stage.description === "string") stage.description = stage.description.replaceAll(oldCompany, newCompany);
    if (stage.recruiter_agency === `${oldCompany} Talent Acquisition`)
      stage.recruiter_agency = `${newCompany} Talent Acquisition`;
  }
}

/**
 * Updates the saved demo's retired sample employer while preserving interview progress.
 * @param {ApiRecord[]} records - The saved demo jobs, changed in place.
 * @param {ApiRecord} updatedSeed - The current sample job that replaces the retired employer.
 * @returns {boolean} Whether a legacy demo job was found and updated.
 */
export function migrateLegacyDemoJob(records, updatedSeed) {
  if (!Array.isArray(records) || !updatedSeed) return false;
  const job = records.find((record) => {
    if (record.id !== "demo-3") return false;
    const wasFactorial = record.company_name === "Factorial" && record.company_domain === "factorialhr.com";
    const isDuplicateMicrosoft = record.company_name === "Microsoft" && record.company_domain === "microsoft.com";
    return wasFactorial || isDuplicateMicrosoft;
  });
  if (!job) return false;

  const oldCompany = job.company_name;
  updateSeedFields(job, updatedSeed);
  updateJobText(job, updatedSeed, oldCompany);
  updateStageText(job, oldCompany, updatedSeed.company_name);
  return true;
}
