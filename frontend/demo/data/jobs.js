/** @fileoverview Browser-only sample records for the interactive demo: jobs, their stages, and the June 2021 history. */

import { formatLocalDate, getDemoMeetingDayOffset } from "./meetingDates.js";
import { technologyRecord } from "./technologies.js";
import { textFor } from "./text.js";

const roles = [
  {
    company: "Google",
    title: "Senior Frontend Engineer",
    status: "ongoing",
    currentStageIndex: 1,
    stages: ["HR", "Technical", "Cultural", "Offer & Decision"],
    keywords: "Accessible high-traffic search UI • React architecture • Measurable performance and Core Web Vitals",
    technologies: ["React", "TypeScript", "JavaScript", "Kubernetes", "Go"],
    domain: "google.com",
    salary: [120000, 155000],
    arrangement: "hybrid",
    statusChangedDaysAgo: 0,
  },
  {
    company: "OpenAI",
    title: "Senior Product Engineer",
    status: "ongoing",
    currentStageIndex: 3,
    stages: ["HR", "Technical", "Technical", "Cultural", "Offer & Decision"],
    keywords: "AI product workflows • Full-stack React and Python • Product evaluation, safety, and reliability",
    technologies: ["React", "TypeScript", "Python", "PostgreSQL", "Kubernetes"],
    domain: "openai.com",
    salary: [145000, 190000],
    arrangement: "remote",
    statusChangedDaysAgo: 1,
  },
  {
    company: "NVIDIA",
    title: "Software Engineer II",
    status: "ongoing",
    currentStageIndex: 2,
    stages: ["HR", "Technical", "Cultural"],
    keywords: "GPU computing platform • Go services • Reliability engineering at global scale",
    technologies: ["Go", "Python", "Docker", "Kubernetes"],
    domain: "nvidia.com",
    salary: [125000, 165000],
    arrangement: "hybrid",
    statusChangedDaysAgo: 2,
  },
  {
    company: "Apple",
    title: "Senior macOS Software Engineer",
    status: "ongoing",
    currentStageIndex: 4,
    stages: ["HR", "Technical", "Technical", "Cultural", "Technical", "Offer & Decision"],
    keywords: "Native macOS features • Swift and AppKit • Privacy, accessibility, and system performance",
    technologies: ["Swift", "AppKit"],
    domain: "apple.com",
    salary: [130000, 170000],
    arrangement: "on_site",
    statusChangedDaysAgo: 0,
  },
  {
    company: "Stripe",
    title: "Senior Product Engineer",
    status: "ongoing",
    currentStageIndex: 1,
    stages: ["HR", "Technical", "Technical", "Cultural"],
    keywords: "Merchant payment flows • TypeScript APIs • Idempotency, edge cases, and clear product UX",
    technologies: ["TypeScript", "React", "Go", "PostgreSQL"],
    domain: "stripe.com",
    salary: [125000, 165000],
    arrangement: "remote",
    referral: true,
    statusChangedDaysAgo: 3,
  },
  {
    company: "Spotify",
    title: "Backend Engineer",
    status: "ongoing",
    currentStageIndex: 0,
    stages: ["HR", "Technical", "Cultural"],
    keywords: "Personalized listening • Go services • Low-latency recommendation and data pipelines",
    technologies: ["Go", "Python", "Kafka", "Kubernetes"],
    domain: "spotify.com",
    salary: { type: "no_min", max: 105000 },
    arrangement: "hybrid",
    statusChangedDaysAgo: 1,
  },
  {
    company: "Microsoft",
    title: "Principal Software Engineer",
    status: "rejected",
    stages: ["HR", "Technical", "Technical", "Cultural"],
    keywords: "Azure Storage architecture • Distributed systems • Cross-team design and service reliability",
    technologies: ["Azure", "Go", "Kubernetes", "PostgreSQL"],
    domain: "microsoft.com",
    salary: { type: "no_max", min: 160000 },
    arrangement: "hybrid",
    statusChangedDaysAgo: 1,
    lastActivityDaysAgo: 45,
    automaticRejectionReason: "Automatically rejected after 30 days without saved activity.",
  },
  {
    company: "Datadog",
    title: "Senior Backend Engineer",
    status: "rejected",
    stages: ["HR", "Technical", "Cultural"],
    keywords: "Telemetry ingestion • Go and Kubernetes • High-throughput services and efficient queries",
    technologies: ["Go", "Kubernetes", "Kafka", "PostgreSQL", "Docker"],
    domain: "datadoghq.com",
    salary: [115000, 150000],
    arrangement: "remote",
    statusChangedDaysAgo: 2,
  },
  {
    company: "Meta",
    title: "Engineering Manager",
    status: "accepted",
    stages: ["HR", "Technical", "Cultural", "Offer & Decision"],
    keywords: "Product infrastructure roadmap • Engineering team development • Reliability at scale",
    technologies: ["React", "Python", "GraphQL", "PyTorch"],
    domain: "meta.com",
    salary: [155000, 205000],
    arrangement: "hybrid",
    statusChangedDaysAgo: 6,
  },
  {
    company: "Northstar Labs",
    title: "Platform Security Engineer",
    status: "waiting",
    stages: [],
    keywords: "Cloud platform security • Kubernetes policy • Infrastructure as code",
    technologies: ["Kubernetes", "Terraform", "Go"],
    domain: "northstar.example",
    salary: [105000, 135000],
    arrangement: "remote",
    createdDaysAgo: 20,
    statusChangedDaysAgo: 3,
  },
  {
    company: "Cedar Systems",
    title: "AI Platform Engineer",
    status: "waiting",
    stages: [],
    keywords: "LLM gateway operations • Identity and secrets • Usage observability",
    technologies: ["Python", "AWS", "Terraform"],
    domain: "cedar.example",
    salary: [110000, 140000],
    arrangement: "hybrid",
    createdDaysAgo: 11,
    statusChangedDaysAgo: 10,
  },
  {
    company: "Bluebird Analytics",
    title: "Application Security Engineer",
    status: "waiting",
    stages: [],
    keywords: "Application security • Secure development lifecycle • Vulnerability remediation",
    technologies: ["Python", "Go", "Docker"],
    domain: "bluebird.example",
    salary: [95000, 125000],
    arrangement: "on_site",
    createdDaysAgo: 5,
    statusChangedDaysAgo: 2,
  },
];

const demoInterviewers = ["Avery Example", "Jordan Sample", "Casey Demo", "Riley Placeholder"];
const demoRecruiters = ["Morgan Sample", "Quinn Example", "Taylor Demo", "Sam Placeholder"];
const demoContacts = [
  "morgan.sample@example.test",
  "quinn.example@example.test",
  "taylor.demo@example.test",
  "sam.placeholder@example.test",
];
const meetingSlots = [
  ["09:00", "09:45"],
  ["10:30", "11:15"],
  ["13:00", "13:45"],
  ["14:30", "15:15"],
  ["11:00", "11:45"],
  ["15:30", "16:15"],
  ["09:30", "10:15"],
  ["13:30", "14:15"],
];

/**
 * Tells whether a stage is the current one or already finished, which decides its status and meeting date.
 * @param {Record<string, any>} role - The sample role the stage belongs to.
 * @param {number} index - Position of the stage within the role.
 * @returns {{ current: boolean, completed: boolean }} The two flags.
 */
function stageProgress(role, index) {
  return {
    current: role.status === "ongoing" && index === role.currentStageIndex,
    completed: role.status !== "ongoing" || index < role.currentStageIndex,
  };
}

/**
 * Builds the meeting fields of a stage; a stage that is still ahead of an ongoing role has no meeting yet.
 * @param {Record<string, any>} role - The sample role the stage belongs to.
 * @param {{ jobId: string, id: string, index: number, now: number }} stage - Identity of the stage and the build time.
 * @param {{ current: boolean, completed: boolean }} progress - Whether the stage is current or finished.
 * @returns {Record<string, any>} The scheduling fields, all null when no meeting is held.
 */
function stageMeeting(role, { jobId, id, index, now }, { current, completed }) {
  if (role.status === "ongoing" && !completed && !current) {
    return { scheduled_at: null, meeting_date: null, meeting_time: null, meeting_url: null };
  }
  const past = completed || role.status !== "ongoing";
  const dayOffset = jobId === "demo-1" && current ? 0 : getDemoMeetingDayOffset(id, now, past ? "past" : "future");
  const meetingDate = new Date(now);
  meetingDate.setDate(meetingDate.getDate() + dayOffset);
  const timeSlot = meetingSlots[(Number(jobId.split("-")[1]) * 2 + index) % meetingSlots.length];
  return {
    scheduled_at: new Date(`${formatLocalDate(meetingDate)}T${timeSlot[0]}:00`).getTime(),
    meeting_date: formatLocalDate(meetingDate),
    meeting_time: `${timeSlot[0]}–${timeSlot[1]}`,
    meeting_url: `https://meet.example.com/${jobId}-stage-${index + 1}`,
  };
}

/**
 * Builds the recruiter fields of a stage; Stripe works through an external agency, every other company in-house.
 * @param {Record<string, any>} role - The sample role the stage belongs to.
 * @param {number} jobNumber - Number in the job's identifier.
 * @param {number} index - Position of the stage within the role.
 * @param {Record<string, any>} text - Sample wording in the interface language.
 * @returns {Record<string, any>} The recruiter fields.
 */
function stageRecruiter(role, jobNumber, index, text) {
  const isExternalRecruiter = role.company === "Stripe";
  return {
    recruiter_name: demoRecruiters[(jobNumber + index) % demoRecruiters.length],
    recruiter_type: isExternalRecruiter ? "external" : "internal",
    recruiter_agency: isExternalRecruiter
      ? text.agencies[jobNumber % text.agencies.length]
      : text.talentTeam(role.company),
    recruiter_contact: demoContacts[(jobNumber + index) % demoContacts.length],
  };
}

/**
 * Builds the questions of a stage; finished stages carry answers, the others carry preparation notes.
 * @param {Record<string, any>} text - Sample wording in the interface language.
 * @param {{ jobId: string, id: string, stageType: string, index: number, now: number }} stage - Identity of the stage.
 * @param {boolean} completed - Whether the stage is finished.
 * @returns {Array<Record<string, any>>} The questions in order.
 */
function stageQuestions(text, { jobId, id, stageType, index, now }, completed) {
  return (text.questions[stageType] || text.questions.Technical)
    .slice(0, 3 + ((index + jobId.length) % 3))
    .map((question, qIndex) => ({
      id: `${id}-question-${qIndex + 1}`,
      stage_id: id,
      order_index: qIndex,
      question,
      answer_notes: completed
        ? text.completedAnswer(text.answers[qIndex % 3])
        : text.prepAnswer(text.prepTopics[qIndex % 3]),
      is_asked: completed,
      created_at: now,
    }));
}

/**
 * Builds one interview stage of a sample job.
 * @param {Record<string, any>} role - The sample role the stage belongs to.
 * @param {string} jobId - Identifier of the job.
 * @param {string} stageType - Kind of stage, such as "HR" or "Technical".
 * @param {number} index - Position of the stage within the role.
 * @param {number} now - Build time in milliseconds.
 * @param {Record<string, any>} text - Sample wording in the interface language.
 * @returns {Record<string, any>} The stage record.
 */
function makeStage(role, jobId, stageType, index, now, text) {
  const id = `${jobId}-stage-${index + 1}`;
  const progress = stageProgress(role, index);
  const jobNumber = Number(jobId.split("-")[1]);
  const interviewerName = demoInterviewers[(jobNumber + index) % demoInterviewers.length];
  const round = role.stages.slice(0, index + 1).filter((name) => name === stageType).length;
  const hasSeveralTechnicalRounds = role.stages.filter((name) => name === "Technical").length > 1;
  return {
    id,
    job_id: jobId,
    order_index: index,
    stage_type: stageType,
    custom_title:
      stageType === "Technical" && hasSeveralTechnicalRounds
        ? text.roundTitle(stageType, round)
        : text.stageTitles[stageType],
    description: text.stageDescription(stageType, role.title, role.company),
    status: progress.current ? "current" : progress.completed ? "completed" : "pending",
    ...stageMeeting(role, { jobId, id, index, now }, progress),
    meeting_type: "video",
    notes: progress.completed ? text.completedNote(text.stageNotes[stageType]) : text.prepNote(interviewerName),
    ...stageRecruiter(role, jobNumber, index, text),
    interviewers: [
      { name: interviewerName, role: text.interviewerRoles[stageType], notes: text.interviewerNote(stageType) },
    ],
    questions: stageQuestions(text, { jobId, id, stageType, index, now }, progress.completed),
  };
}

/**
 * Returns a role with its title and highlights in the language of `text`.
 * @param {Record<string, any>} role - The English sample role.
 * @param {number} index - Position of the role in the list.
 * @param {Record<string, any>} text - Sample wording in the interface language.
 * @returns {Record<string, any>} The role with its wording translated.
 */
function localizeRole(role, index, text) {
  const local = text.roles?.[index];
  if (!local) return { ...role, focus: role.keywords.split(" • ")[0].toLowerCase() };
  return { ...role, title: local.title, keywords: local.keywords, focus: local.focus };
}

/**
 * Tells whether a title marks a senior level; it reads the English title so every language agrees.
 * @param {string} title - English job title.
 * @returns {boolean} True for senior, principal, staff, and manager titles.
 */
function isSeniorTitle(title) {
  return (
    title.startsWith("Senior") ||
    title.startsWith("Principal") ||
    title.startsWith("Staff") ||
    title.includes("Manager")
  );
}

const now = Date.now();

/**
 * Builds the sample jobs with their wording in one language. Only text differs between languages.
 *
 * @param {string} [language] - Interface language code.
 * @returns {Array<Record<string, any>>} The sample jobs.
 */
export function buildDemoJobs(language = "en") {
  const text = textFor(language);
  const jobs = roles.map((englishRole, index) =>
    buildDemoJob(localizeRole(englishRole, index, text), englishRole, index, text),
  );
  assignMeetingTimes(jobs);
  return jobs;
}

/**
 * Reads the salary range of a sample role, which is either `[min, max]` or an object with an optional minimum and maximum.
 * @param {Record<string, any>} role - The sample role.
 * @returns {[number | null, number | null]} Minimum and maximum, null when open.
 */
function salaryBounds(role) {
  if (Array.isArray(role.salary)) return [role.salary[0], role.salary[1]];
  return [role.salary.min ?? null, role.salary.max ?? null];
}

/**
 * Words the expected salary of a sample role.
 * @param {Record<string, any>} role - The sample role.
 * @param {Record<string, any>} text - Sample wording in the interface language.
 * @returns {string} A range, a ceiling or a floor, depending on the role's salary type.
 */
function expectedSalaryText(role, text) {
  if (role.salary.type === "no_min") return text.salaryUpTo(role.salary.max);
  if (role.salary.type === "no_max") return text.salaryFrom(role.salary.min);
  return text.salaryRange(role.salary[0], role.salary[1]);
}

/**
 * Builds the history of a sample job: its creation and, when later, its last status change.
 * @param {string} status - Current status of the job.
 * @param {number} createdAt - Creation time in seconds.
 * @param {number} statusChangedAt - Time of the last status change in seconds.
 * @returns {Array<{ occurred_at: number, action: string }>} The history entries.
 */
function demoJobHistory(status, createdAt, statusChangedAt) {
  const history = [{ occurred_at: createdAt, action: "created" }];
  if (statusChangedAt > createdAt) history.push({ occurred_at: statusChangedAt, action: `moved to ${status}` });
  return history;
}

/**
 * Fills the fields that summarize the current stage of a job from its stages.
 * @param {Record<string, any>} job - The sample job, changed in place.
 */
function summarizeStages(job) {
  const currentIndex = job.stages.findIndex((stage) => stage.status === "current");
  const current = job.stages[currentIndex];
  job.current_stage_title = current ? current.custom_title || current.stage_type : undefined;
  job.current_stage_title_is_type = Boolean(current && !current.custom_title);
  job.current_stage_index = current ? currentIndex + 1 : undefined;
  job.total_stages_count = job.stages.length;
}

/**
 * Builds the recruiter fields of a sample job.
 * @param {Record<string, any>} role - The sample role.
 * @param {number} index - Position of the role in the list.
 * @param {Record<string, any>} text - Sample wording in the interface language.
 * @returns {Record<string, any>} The recruiter fields.
 */
function jobRecruiter(role, index, text) {
  const isExternalRecruiter = role.company === "Stripe";
  return {
    recruiter_type: isExternalRecruiter ? "external" : "internal",
    recruiter_name: demoRecruiters[(index + 1) % demoRecruiters.length],
    recruiter_agency: isExternalRecruiter ? text.agencies[index % text.agencies.length] : text.talentTeam(role.company),
    recruiter_contact: demoContacts[index % demoContacts.length],
  };
}

/**
 * Builds the preparation notes of a sample job.
 * @param {Record<string, any>} role - The sample role in the interface language.
 * @param {Record<string, any>} englishRole - The same role in English, which decides its seniority.
 * @param {number} index - Position of the role in the list.
 * @param {Record<string, any>} text - Sample wording in the interface language.
 * @returns {Record<string, any>} The note fields.
 */
function jobNotes(role, englishRole, index, text) {
  return {
    description: text.description(role),
    company_overview: text.companyOverview(role.company),
    company_domain: role.domain,
    interview_notes: `${text.interviewPrep[index % text.interviewPrep.length]} ${text.interviewFollowUps[index % 3]}`,
    reasons_to_change: text.reasonsToChange(role.focus),
    experience_notes: text.experienceNotes(role.focus, role.title, isSeniorTitle(englishRole.title)),
    expected_salary: expectedSalaryText(role, text),
  };
}

/**
 * Builds one sample job with its stages.
 * @param {Record<string, any>} role - The sample role in the interface language.
 * @param {Record<string, any>} englishRole - The same role in English.
 * @param {number} index - Position of the role in the list.
 * @param {Record<string, any>} text - Sample wording in the interface language.
 * @returns {Record<string, any>} The job record.
 */
function buildDemoJob(role, englishRole, index, text) {
  const secondsAgo = (days) => Math.floor((now - days * 86400000) / 1000);
  const [salaryMin, salaryMax] = salaryBounds(role);
  const createdAt = secondsAgo(role.createdDaysAgo ?? index * 2);
  const statusChangedAt = secondsAgo(role.statusChangedDaysAgo ?? index);
  const job = {
    id: `demo-${index + 1}`,
    company_name: role.company,
    position_title: role.title,
    status: role.status,
    salary_type: role.salary.type || "limited",
    salary_min: salaryMin,
    salary_max: salaryMax,
    salary_currency: "EUR",
    ...jobRecruiter(role, index, text),
    job_post_url: null,
    application_url: `https://careers.${role.domain}`,
    avatar_seed: role.company,
    keyword_note: role.keywords,
    ...jobNotes(role, englishRole, index, text),
    work_arrangement: role.arrangement,
    employment_type: "permanent",
    is_referral: Boolean(role.referral),
    order_index: index,
    application_sent_date:
      role.status === "waiting" && !role.referral ? formatLocalDate(new Date(createdAt * 1000)) : undefined,
    created_at: createdAt,
    status_changed_at: statusChangedAt,
    history: demoJobHistory(role.status, createdAt, statusChangedAt),
    updated_at: Math.floor(now / 1000),
    last_activity_at: secondsAgo(role.lastActivityDaysAgo ?? 0),
    automatic_rejection_reason: role.automaticRejectionReason || "",
    attachments: [],
    interviewers: [],
    stages: [],
    technologies: role.technologies.map(technologyRecord),
  };
  job.stages = role.stages.map((stageType, stageIndex) => makeStage(role, job.id, stageType, stageIndex, now, text));
  summarizeStages(job);
  return job;
}

const meetingTimes = [
  "09:00–09:45",
  "10:00–10:45",
  "11:00–11:45",
  "13:00–13:45",
  "14:00–14:45",
  "15:00–15:45",
  "16:00–16:45",
];
function assignMeetingTimes(jobs) {
  const scheduledStagesByDate = new Map();
  for (const job of jobs) {
    for (const stage of job.stages) {
      if (!stage.meeting_date) continue;
      const stagesOnDate = scheduledStagesByDate.get(stage.meeting_date) || [];
      stagesOnDate.push(stage);
      scheduledStagesByDate.set(stage.meeting_date, stagesOnDate);
    }
  }
  for (const stages of scheduledStagesByDate.values()) {
    stages.sort((a, b) => a.job_id.localeCompare(b.job_id) || a.order_index - b.order_index);
    stages.forEach((stage, index) => {
      stage.meeting_time = meetingTimes[index % meetingTimes.length];
      const startTime = stage.meeting_time.split("–")[0];
      stage.scheduled_at = new Date(`${stage.meeting_date}T${startTime}:00`).getTime();
    });
  }
}

/** The sample jobs as first saved, in English. */
export const initialJobs = buildDemoJobs("en");

const historicalRecords = [
  {
    company: "Morrow Design Co.",
    role: "UX Designer",
    status: "accepted",
    date: "2021-06-03",
    arrangement: "remote",
    salaryMin: 65000,
    salaryMax: 82000,
  },
  {
    company: "Cinder Analytics",
    role: "Data Analyst",
    status: "rejected",
    date: "2021-06-07",
    arrangement: "hybrid",
    salaryMin: 58000,
    salaryMax: 74000,
  },
  {
    company: "Saffron Labs",
    role: "Product Manager",
    status: "rejected",
    date: "2021-06-09",
    arrangement: "remote",
    salaryMin: 72000,
    salaryMax: 91000,
  },
  {
    company: "Kestrel Mobility",
    role: "iOS Engineer",
    status: "rejected",
    date: "2021-06-11",
    arrangement: "hybrid",
    salaryMin: 78000,
    salaryMax: 98000,
  },
  {
    company: "Lattice Grove",
    role: "Customer Success Engineer",
    status: "rejected",
    date: "2021-06-14",
    arrangement: "remote",
    salaryMin: 62000,
    salaryMax: 80000,
  },
  {
    company: "Orbit Foundry",
    role: "QA Automation Engineer",
    status: "rejected",
    date: "2021-06-16",
    arrangement: "hybrid",
    salaryMin: 60000,
    salaryMax: 79000,
  },
  {
    company: "Stonebridge Health",
    role: "Product Designer",
    status: "rejected",
    date: "2021-06-18",
    arrangement: "remote",
    salaryMin: 68000,
    salaryMax: 86000,
  },
  {
    company: "Redfern Commerce",
    role: "Backend Engineer",
    status: "rejected",
    date: "2021-06-21",
    arrangement: "hybrid",
    salaryMin: 76000,
    salaryMax: 96000,
  },
  {
    company: "Silverpath Energy",
    role: "Data Engineer",
    status: "rejected",
    date: "2021-06-24",
    arrangement: "remote",
    salaryMin: 74000,
    salaryMax: 94000,
  },
  {
    company: "Atlas Harbor",
    role: "Technical Writer",
    status: "rejected",
    date: "2021-06-28",
    arrangement: "hybrid",
    salaryMin: 54000,
    salaryMax: 70000,
  },
];

/**
 * Builds the closed sample jobs of the June 2021 search period. Each copies a current sample job's notes.
 *
 * @param {{ language?: string, periodId?: string, firstOrderIndex?: number }} [options] - Wording language, period, and first board position.
 * @returns {Array<Record<string, any>>} The historical sample jobs.
 */
export function buildHistoricalDemoJobs({
  language = "en",
  periodId = "demo-period-june-2021",
  firstOrderIndex = 0,
} = {}) {
  const text = textFor(language);
  const baseJobs = buildDemoJobs(language);
  return historicalRecords.map((record, index) => {
    const job = JSON.parse(JSON.stringify(baseJobs[index % baseJobs.length]));
    const role = text.historicalRoles?.[index] || record.role;
    const timestamp = Math.floor(Date.parse(`${record.date}T12:00:00Z`) / 1000);
    Object.assign(job, {
      id: `demo-period-june-2021-${index + 1}`,
      company_name: record.company,
      position_title: role,
      status: record.status,
      status_changed_at: timestamp,
      created_at: timestamp,
      updated_at: timestamp,
      last_activity_at: timestamp,
      automatic_rejection_reason: "",
      search_period_id: periodId,
      order_index: firstOrderIndex + index,
      avatar_seed: record.company,
      job_post_url: `https://careers.${record.company.toLowerCase().replaceAll(" ", "-")}.example.test`,
      company_domain: `${record.company.toLowerCase().replaceAll(" ", "-")}.example.test`,
      description: text.historicalDescription(role, record.company),
      company_overview: text.historicalOverview(record.company),
      keyword_note: text.historicalKeywords(role),
      expected_salary: text.salaryRange(record.salaryMin, record.salaryMax),
      salary_min: record.salaryMin,
      salary_max: record.salaryMax,
      work_arrangement: record.arrangement,
      is_referral: false,
      application_sent_date: record.date,
      stages: [],
      interviewers: [],
      technologies: [],
      attachments: [],
      total_stages_count: 0,
    });
    delete job.current_stage_title;
    delete job.current_stage_title_is_type;
    delete job.current_stage_index;
    return job;
  });
}
