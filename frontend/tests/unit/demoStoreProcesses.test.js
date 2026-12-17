/**
 * @fileoverview Unit tests for the demo store's processes: listing and filtering, single processes, stages, questions, and attachments.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DAY,
  freezeClock,
  KEYS,
  loadStore,
  makeJob,
  makeStage,
  NOW_SECONDS,
  readStored,
  seedSettledStorage,
  TODAY,
} from "./demoStoreHarness.js";

const files = vi.hoisted(() => new Map());
vi.mock("../../demo/fileStore.js", () => ({
  saveFile: vi.fn(async (id, blob) => files.set(String(id), blob)),
  readFile: vi.fn(async (id) => files.get(String(id))),
  deleteFile: vi.fn(async (id) => files.delete(String(id))),
  replaceFiles: vi.fn(async (replacement) => {
    files.clear();
    replacement.forEach((blob, id) => files.set(String(id), blob));
  }),
}));

const catalog = [
  { id: "tech-a", name: "Alpha", aliases: [] },
  { id: "tech-b", name: "Beta", aliases: ["B"] },
];

/**
 * Loads the store over a settled board holding the given jobs.
 * @param {object[]} jobs - Saved processes.
 * @param {Record<string, unknown>} [extra] - More saved board fields.
 * @returns {Promise<any>} The store's API.
 */
async function loadWith(jobs, extra = {}) {
  seedSettledStorage({ jobs, technologies: catalog, ...extra });
  return (await loadStore()).demoApi;
}

beforeEach(() => {
  vi.resetModules();
  window.localStorage.clear();
  files.clear();
  freezeClock();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("demo processes: listing", () => {
  const board = () => [
    makeJob({
      id: "a",
      company_name: "Acme",
      position_title: "Backend",
      status: "waiting",
      order_index: 2,
      keyword_note: "Go services",
    }),
    makeJob({
      id: "b",
      company_name: "Bolt",
      position_title: "Designer",
      status: "ongoing",
      order_index: 0,
      description: "Figma systems",
    }),
    makeJob({ id: "c", company_name: "Cargo", position_title: "Analyst", status: "rejected", order_index: 1 }),
  ];

  it("lists every process ordered by its position", async () => {
    const demoApi = await loadWith(board());

    expect((await demoApi.getJobs()).map((job) => job.id)).toEqual(["b", "c", "a"]);
  });

  it("filters by status", async () => {
    const demoApi = await loadWith(board());

    expect((await demoApi.getJobs("ongoing")).map((job) => job.id)).toEqual(["b"]);
    expect(await demoApi.getJobs("accepted")).toEqual([]);
  });

  it.each([
    ["company", "BOLT", ["b"]],
    ["position title", "analyst", ["c"]],
    ["keyword note", "go serv", ["a"]],
    ["description", "figma", ["b"]],
    ["surrounding spaces", "  acme  ", ["a"]],
    ["nothing", "zzz", []],
    ["a blank search", "   ", ["b", "c", "a"]],
  ])("searches by %s", async (_label, term, expected) => {
    const demoApi = await loadWith(board());

    expect((await demoApi.getJobs("all", term)).map((job) => job.id)).toEqual(expected);
  });

  it("combines the status filter with the search", async () => {
    const demoApi = await loadWith(board());

    expect(await demoApi.getJobs("waiting", "bolt")).toEqual([]);
    expect((await demoApi.getJobs("waiting", "acme")).map((job) => job.id)).toEqual(["a"]);
  });

  it("returns copies so callers cannot edit saved processes", async () => {
    const demoApi = await loadWith(board());

    (await demoApi.getJobs())[0].company_name = "Changed";

    expect((await demoApi.getJob("b")).company_name).toBe("Bolt");
  });

  it("counts processes per status", async () => {
    const demoApi = await loadWith([...board(), makeJob({ id: "d", status: "accepted", order_index: 3 })]);

    expect(await demoApi.getJobCounts()).toEqual({ all: 4, waiting: 1, ongoing: 1, accepted: 1, rejected: 1 });
  });
});

describe("demo processes: single process", () => {
  it("rejects an unknown process", async () => {
    const demoApi = await loadWith([makeJob()]);

    await expect(demoApi.getJob("missing")).rejects.toThrow("Selection process not found");
  });

  it("finds a process by a numeric-looking ID given as a number", async () => {
    const demoApi = await loadWith([makeJob({ id: "7" })]);

    expect((await demoApi.getJob(/** @type {any} */ (7))).id).toBe("7");
  });

  it("gives each stored attachment a download link and skips attachments whose file is gone", async () => {
    const createObjectURL = vi
      .spyOn(URL, "createObjectURL")
      .mockImplementation((blob) => `blob:${/** @type {Blob} */ (blob).size}`);
    files.set("att-1", new Blob(["12345"]));
    const demoApi = await loadWith([makeJob({ attachments: [{ id: "att-1" }, { id: "att-2" }] })]);

    const job = await demoApi.getJob("job-1");

    expect(job.attachments).toEqual([{ id: "att-1", download_url: "blob:5" }, { id: "att-2" }]);
    expect(createObjectURL).toHaveBeenCalledTimes(1);
  });
});

describe("demo processes: creating", () => {
  it("fills defaults, stamps the times and saves the process", async () => {
    const demoApi = await loadWith([makeJob()]);

    const created = await demoApi.createJob({ position_title: "Engineer" });

    expect(created).toMatchObject({
      company_name: "Unknown",
      avatar_seed: "Unknown",
      status: "waiting",
      salary_type: "unknown",
      salary_currency: "EUR",
      work_arrangement: "unknown",
      employment_type: "unknown",
      recruiter_type: "none",
      is_referral: false,
      application_sent_date: TODAY,
      order_index: 1,
      created_at: NOW_SECONDS,
      last_activity_at: NOW_SECONDS,
      history: [{ occurred_at: NOW_SECONDS, action: "created" }],
      stages: [],
      total_stages_count: 0,
      search_period_id: null,
    });
    expect(created.id).toMatch(/^demo-job-[0-9a-f-]{36}$/);
    expect(readStored(KEYS.jobs).map((job) => job.id)).toEqual(["job-1", created.id]);
  });

  it("keeps the details it is given and leaves the application date empty for a referral", async () => {
    const demoApi = await loadWith([]);

    const created = await demoApi.createJob({
      company_name: "Globex",
      position_title: "Lead",
      salary_min: 0,
      salary_max: 90000,
      salary_type: "limited",
      salary_currency: "USD",
      is_referral: true,
      work_arrangement: "remote",
      employment_type: "permanent",
      job_post_url: "https://example.test/job",
      recruiter_name: "Sam",
      recruiter_agency: "Talent Co",
      description: "Build things",
    });

    expect(created).toMatchObject({
      company_name: "Globex",
      avatar_seed: "Globex",
      salary_min: 0,
      salary_max: 90000,
      salary_type: "limited",
      salary_currency: "USD",
      is_referral: true,
      application_sent_date: null,
      work_arrangement: "remote",
      job_post_url: "https://example.test/job",
      recruiter_name: "Sam",
      recruiter_agency: "Talent Co",
      description: "Build things",
    });
  });

  it("starts the standard four stages when asked", async () => {
    const demoApi = await loadWith([]);

    const created = await demoApi.createJob({ position_title: "Engineer", create_default_stages: true });

    expect(created.stages.map((stage) => [stage.stage_type, stage.order_index, stage.status])).toEqual([
      ["HR", 0, "pending"],
      ["Technical", 1, "pending"],
      ["Cultural", 2, "pending"],
      ["Offer & Decision", 3, "pending"],
    ]);
    expect(created.total_stages_count).toBe(4);
    expect(created.current_stage_index).toBeUndefined();
  });

  it("places a new process in the search period that covers today", async () => {
    const periods = [
      { id: "old", name: "Old", start_date: "2026-01-01", end_date: "2026-12-31" },
      { id: "now", name: "Now", start_date: "2027-03-01", end_date: "" },
    ];
    const demoApi = await loadWith([], { periods });

    expect((await demoApi.createJob({ position_title: "A" })).search_period_id).toBe("now");
    expect((await demoApi.createJob({ position_title: "B", search_period_id: "old" })).search_period_id).toBe("old");
  });

  it("rejects a search period that does not exist", async () => {
    const demoApi = await loadWith([]);

    await expect(demoApi.createJob({ position_title: "A", search_period_id: "nope" })).rejects.toThrow(
      "Search period not found",
    );
    expect(await demoApi.getJobCounts()).toMatchObject({ all: 0 });
  });
});

describe("demo processes: updating", () => {
  const stored = (id = "job-1") => readStored(KEYS.jobs).find((job) => job.id === id);

  it("rejects an unknown process", async () => {
    const demoApi = await loadWith([makeJob()]);

    await expect(demoApi.updateJob("missing", { company_name: "X" })).rejects.toThrow("Selection process not found");
  });

  it("records a history entry for each changed text field and none for unchanged ones", async () => {
    const demoApi = await loadWith([
      makeJob({ company_name: "Acme", position_title: "Engineer", keyword_note: "same" }),
    ]);

    const updated = await demoApi.updateJob("job-1", {
      company_name: "Globex",
      position_title: "Lead",
      keyword_note: "same",
      description: "new text",
      company_overview: "about us",
    });

    expect(updated.history.map((entry) => entry.action)).toEqual([
      "changed company",
      "changed role",
      "changed job description",
      "changed company and role overview",
    ]);
    expect(updated).toMatchObject({ company_name: "Globex", position_title: "Lead", updated_at: NOW_SECONDS });
    expect(stored().company_name).toBe("Globex");
  });

  it("saves a blank company as Unknown", async () => {
    const demoApi = await loadWith([makeJob()]);

    expect((await demoApi.updateJob("job-1", { company_name: "   " })).company_name).toBe("Unknown");
  });

  it("moves the status, stamps the change time and records it once", async () => {
    vi.setSystemTime(new Date((NOW_SECONDS + DAY) * 1000));
    const demoApi = await loadWith([makeJob({ automatic_rejection_reason: "Automatically rejected" })]);

    const updated = await demoApi.updateJob("job-1", { status: "accepted" });
    const again = await demoApi.updateJob("job-1", { status: "accepted" });

    expect(updated).toMatchObject({
      status: "accepted",
      status_changed_at: NOW_SECONDS + DAY,
      automatic_rejection_reason: "",
    });
    expect(again.history.filter((entry) => entry.action === "moved to accepted")).toHaveLength(1);
  });

  it("does not stamp a status change when the status is unchanged", async () => {
    const demoApi = await loadWith([makeJob({ status_changed_at: 100 })]);

    const updated = await demoApi.updateJob("job-1", { status: "waiting", expected_salary: "60k" });

    expect(updated.status_changed_at).toBe(100);
    expect(updated.history).toEqual([]);
  });

  it("assigns, validates and clears the search period", async () => {
    const demoApi = await loadWith([makeJob()], {
      periods: [{ id: "p1", name: "P", start_date: "2027-01-01", end_date: "" }],
    });

    expect((await demoApi.updateJob("job-1", { search_period_id: "p1" })).search_period_id).toBe("p1");
    await expect(demoApi.updateJob("job-1", { search_period_id: "nope" })).rejects.toThrow("Search period not found");
    expect(stored().search_period_id).toBe("p1");
    expect((await demoApi.updateJob("job-1", { search_period_id: "" })).search_period_id).toBeNull();
  });

  it("replaces the technology list from the catalog and records the change", async () => {
    const demoApi = await loadWith([makeJob()]);

    const updated = await demoApi.updateJob("job-1", { technology_ids: ["tech-b", "tech-a"] });

    expect(updated.technologies).toEqual([
      { id: "tech-b", name: "Beta", aliases: ["B"] },
      { id: "tech-a", name: "Alpha", aliases: [] },
    ]);
    expect(updated.history.map((entry) => entry.action)).toEqual(["changed tech stack"]);
    expect(updated).not.toHaveProperty("technology_ids");
    expect((await demoApi.updateJob("job-1", { technology_ids: [] })).technologies).toEqual([]);
  });

  it.each([
    ["an unknown technology", ["tech-a", "tech-zzz"]],
    ["a repeated technology", ["tech-a", "tech-a"]],
    ["a value that is not a list", "tech-a"],
  ])("rejects %s and keeps the saved list", async (_label, ids) => {
    const demoApi = await loadWith([makeJob({ technologies: [{ id: "tech-b", name: "Beta" }] })]);

    await expect(demoApi.updateJob("job-1", { technology_ids: ids })).rejects.toThrow(
      "Choose technologies from the catalog.",
    );

    expect(stored().technologies).toEqual([{ id: "tech-b", name: "Beta" }]);
  });

  it("keeps stage totals and the current stage title in step with edits", async () => {
    const stages = [
      makeStage("s1", { status: "completed" }),
      makeStage("s2", { status: "current", stage_type: "Technical", custom_title: "Pairing" }),
    ];
    const demoApi = await loadWith([makeJob({ stages })]);

    const updated = await demoApi.updateJob("job-1", { description: "x" });

    expect(updated).toMatchObject({
      total_stages_count: 2,
      current_stage_index: 2,
      current_stage_title: "Pairing",
      current_stage_title_is_type: false,
    });
  });
});

describe("demo processes: deleting and ordering", () => {
  it("deletes a process together with its attachment files", async () => {
    files.set("att-1", new Blob(["a"]));
    files.set("other", new Blob(["b"]));
    const demoApi = await loadWith([
      makeJob({ attachments: [{ id: "att-1" }] }),
      makeJob({ id: "job-2", order_index: 1 }),
    ]);

    await expect(demoApi.deleteJob("job-1")).resolves.toEqual({ success: true });

    expect((await demoApi.getJobs()).map((job) => job.id)).toEqual(["job-2"]);
    expect(readStored(KEYS.jobs).map((job) => job.id)).toEqual(["job-2"]);
    expect([...files.keys()]).toEqual(["other"]);
  });

  it("rejects deleting an unknown process", async () => {
    const demoApi = await loadWith([makeJob()]);

    await expect(demoApi.deleteJob("missing")).rejects.toThrow("Selection process not found");
    expect(await demoApi.getJobCounts()).toMatchObject({ all: 1 });
  });

  it("reorders processes, touching only those whose position changed and ignoring unknown IDs", async () => {
    const old = NOW_SECONDS - 100;
    const demoApi = await loadWith([
      makeJob({ id: "a", order_index: 0, last_activity_at: old }),
      makeJob({ id: "b", order_index: 1, last_activity_at: old }),
      makeJob({ id: "c", order_index: 2, last_activity_at: old }),
    ]);

    await expect(demoApi.reorderJobs(["c", "b", "ghost", "a"])).resolves.toEqual({ success: true });

    const jobs = await demoApi.getJobs();
    expect(jobs.map((job) => [job.id, job.order_index, job.last_activity_at])).toEqual([
      ["c", 0, NOW_SECONDS],
      ["b", 1, old],
      ["a", 3, NOW_SECONDS],
    ]);
    expect(readStored(KEYS.jobs).map((job) => job.id)).toEqual(["c", "b", "a"]);
  });
});

describe("demo processes: stages", () => {
  const stored = () => readStored(KEYS.jobs)[0];

  it("creates the first stage as ongoing and records the move", async () => {
    const demoApi = await loadWith([makeJob()]);

    const stage = await demoApi.createStage({ job_id: "job-1" });

    expect(stage).toMatchObject({
      job_id: "job-1",
      stage_type: "HR",
      status: "pending",
      order_index: 0,
      custom_title: null,
      meeting_type: "video",
    });
    expect(stage.id).toMatch(/^demo-stage-/);
    expect(stored()).toMatchObject({ status: "ongoing", total_stages_count: 1, status_changed_at: NOW_SECONDS });
    expect(stored().history).toEqual([{ occurred_at: NOW_SECONDS, action: "moved to ongoing" }]);
  });

  it("keeps the status when adding later stages and uses the details given", async () => {
    const demoApi = await loadWith([makeJob({ status: "accepted", stages: [makeStage("s1")] })]);

    const stage = await demoApi.createStage({
      job_id: "job-1",
      stage_type: "Technical",
      custom_title: "Live coding",
      description: "Pairing",
      status: "current",
    });

    expect(stage).toMatchObject({
      order_index: 1,
      stage_type: "Technical",
      custom_title: "Live coding",
      description: "Pairing",
      status: "current",
    });
    expect(stored()).toMatchObject({
      status: "accepted",
      total_stages_count: 2,
      current_stage_index: 2,
      current_stage_title: "Live coding",
      current_stage_title_is_type: false,
    });
  });

  it("shows the stage type as the current title when the stage has no custom title", async () => {
    const demoApi = await loadWith([
      makeJob({ stages: [makeStage("s1", { status: "current", stage_type: "Cultural" })] }),
    ]);

    await demoApi.updateStage("s1", { notes: "n" });

    expect(stored()).toMatchObject({ current_stage_title: "Cultural", current_stage_title_is_type: true });
  });

  it("rejects creating a stage for an unknown process", async () => {
    const demoApi = await loadWith([]);

    await expect(demoApi.createStage({ job_id: "missing" })).rejects.toThrow("Selection process not found");
  });

  it("updates a stage found in any process", async () => {
    const demoApi = await loadWith([
      makeJob({ stages: [makeStage("s1")] }),
      makeJob({ id: "job-2", order_index: 1, stages: [makeStage("s2")] }),
    ]);

    const updated = await demoApi.updateStage("s2", { notes: "Went well", status: "completed" });

    expect(updated).toMatchObject({ id: "s2", notes: "Went well", status: "completed" });
    expect(readStored(KEYS.jobs)[1].stages[0].notes).toBe("Went well");
    expect(readStored(KEYS.jobs)[0].stages[0].notes).toBe("");
  });

  it("rejects stage changes for an unknown stage", async () => {
    const demoApi = await loadWith([makeJob({ stages: [makeStage("s1")] })]);

    await expect(demoApi.updateStage("nope", {})).rejects.toThrow("Interview stage not found");
    await expect(demoApi.setCurrentStage("nope")).rejects.toThrow("Interview stage not found");
    await expect(demoApi.scheduleMeeting("nope", {})).rejects.toThrow("Interview stage not found");
    await expect(demoApi.deleteStage("nope")).rejects.toThrow("Interview stage not found");
  });

  it("makes one stage current and completes the previous current stage only", async () => {
    const stages = [
      makeStage("s1", { status: "current" }),
      makeStage("s2", { status: "pending" }),
      makeStage("s3", { status: "completed" }),
    ];
    const demoApi = await loadWith([makeJob({ stages })]);

    const current = await demoApi.setCurrentStage("s2");

    expect(current.status).toBe("current");
    expect(stored().stages.map((stage) => stage.status)).toEqual(["completed", "current", "completed"]);
    expect(stored()).toMatchObject({ current_stage_index: 2 });
  });

  it("keeps the current stage current when it is chosen again", async () => {
    const demoApi = await loadWith([makeJob({ stages: [makeStage("s1", { status: "current" }), makeStage("s2")] })]);

    await demoApi.setCurrentStage("s1");

    expect(stored().stages.map((stage) => stage.status)).toEqual(["current", "pending"]);
  });

  it("schedules a meeting on a stage", async () => {
    const demoApi = await loadWith([makeJob({ stages: [makeStage("s1")] })]);

    const scheduled = await demoApi.scheduleMeeting("s1", {
      meeting_date: "2027-04-01",
      meeting_time: "10:00",
      meeting_url: "https://meet.example.test/x",
    });

    expect(scheduled).toMatchObject({
      meeting_date: "2027-04-01",
      meeting_time: "10:00",
      meeting_url: "https://meet.example.test/x",
    });
    expect(stored().stages[0].meeting_date).toBe("2027-04-01");
  });

  it("deletes a stage, renumbers the rest and detaches its attachments", async () => {
    const attachments = [
      { id: "a1", stage_id: "s1" },
      { id: "a2", stage_id: "s2" },
      { id: "a3", stage_id: null },
    ];
    const demoApi = await loadWith([
      makeJob({
        attachments,
        stages: [
          makeStage("s1"),
          makeStage("s2", { order_index: 1 }),
          makeStage("s3", { order_index: 2, status: "current" }),
        ],
      }),
    ]);

    await expect(demoApi.deleteStage("s1")).resolves.toEqual({ success: true });

    expect(stored().stages.map((stage) => [stage.id, stage.order_index])).toEqual([
      ["s2", 0],
      ["s3", 1],
    ]);
    expect(stored().attachments.map((item) => item.stage_id)).toEqual([null, "s2", null]);
    expect(stored()).toMatchObject({ total_stages_count: 2, current_stage_index: 2 });
  });

  it("reorders stages, ignoring unknown IDs", async () => {
    const demoApi = await loadWith([
      makeJob({ stages: [makeStage("s1"), makeStage("s2", { order_index: 1 }), makeStage("s3", { order_index: 2 })] }),
    ]);

    await expect(demoApi.reorderStages("job-1", ["s3", "ghost", "s1", "s2"])).resolves.toEqual({ success: true });

    expect(stored().stages.map((stage) => [stage.id, stage.order_index])).toEqual([
      ["s3", 0],
      ["s1", 1],
      ["s2", 2],
    ]);
    await expect(demoApi.reorderStages("missing", [])).rejects.toThrow("Selection process not found");
  });
});

describe("demo processes: meetings", () => {
  const board = () => [
    makeJob({
      recruiter_name: "Job Recruiter",
      recruiter_agency: "Job Agency",
      stages: [
        makeStage("s1", {
          meeting_date: "2027-04-01",
          meeting_time: "09:00",
          recruiter_name: "Stage Recruiter",
          description: "Intro",
        }),
        makeStage("s2", { meeting_date: "2027-04-02" }),
        makeStage("s3"),
      ],
    }),
    makeJob({
      id: "job-2",
      company_name: "Bolt",
      order_index: 1,
      stages: [makeStage("s4", { meeting_date: "2027-04-01" })],
    }),
  ];

  it("lists every scheduled meeting with its process details, preferring the stage recruiter", async () => {
    const demoApi = await loadWith(board());

    const meetings = await demoApi.getMeetings();

    expect(meetings.map((meeting) => meeting.stage_id)).toEqual(["s1", "s2", "s4"]);
    expect(meetings[0]).toMatchObject({
      job_id: "job-1",
      company_name: "Acme",
      position_title: "Engineer",
      job_status: "waiting",
      meeting_time: "09:00",
      stage_description: "Intro",
      recruiter_name: "Stage Recruiter",
      recruiter_agency: "Job Agency",
    });
    expect(meetings[1].recruiter_name).toBe("Job Recruiter");
  });

  it("lists only the meetings on the requested day", async () => {
    const demoApi = await loadWith(board());

    expect((await demoApi.getMeetings("2027-04-01")).map((meeting) => meeting.stage_id)).toEqual(["s1", "s4"]);
    expect(await demoApi.getMeetings("2030-01-01")).toEqual([]);
  });
});

describe("demo processes: interview questions", () => {
  const board = () => [
    makeJob({
      stages: [
        makeStage("s1", {
          questions: [
            { id: "q1", question: "Why us?", order_index: 0 },
            { id: "q2", question: "Why now?", order_index: 1 },
          ],
        }),
      ],
    }),
    makeJob({
      id: "job-2",
      order_index: 1,
      stages: [makeStage("s2"), makeStage("s3", { questions: [{ id: "q3", question: "Salary?", order_index: 0 }] })],
    }),
  ];
  const savedQuestions = (jobIndex, stageIndex) => readStored(KEYS.jobs)[jobIndex].stages[stageIndex].questions;

  it("adds a question at the end of a stage", async () => {
    const demoApi = await loadWith(board());

    const question = await demoApi.createQuestion({ stage_id: "s1", question: "Team size?" });

    expect(question).toMatchObject({
      stage_id: "s1",
      order_index: 2,
      question: "Team size?",
      answer_notes: "",
      is_asked: false,
      created_at: NOW_SECONDS * 1000,
    });
    expect(question.id).toMatch(/^demo-question-/);
    expect(savedQuestions(0, 0).map((item) => item.id)).toEqual(["q1", "q2", question.id]);
    await expect(demoApi.createQuestion({ stage_id: "nope", question: "x" })).rejects.toThrow(
      "Interview stage not found",
    );
  });

  it("keeps the answer notes given when adding a question", async () => {
    const demoApi = await loadWith(board());

    expect(
      (await demoApi.createQuestion({ stage_id: "s1", question: "Q", answer_notes: "Prepared" })).answer_notes,
    ).toBe("Prepared");
  });

  it("reorders the questions of a stage, ignoring unknown IDs", async () => {
    const demoApi = await loadWith(board());

    await expect(demoApi.reorderQuestions("s1", ["q2", "ghost", "q1"])).resolves.toEqual({ success: true });

    expect(savedQuestions(0, 0).map((item) => [item.id, item.order_index])).toEqual([
      ["q2", 0],
      ["q1", 1],
    ]);
    await expect(demoApi.reorderQuestions("nope", [])).rejects.toThrow("Interview stage not found");
  });

  it("updates a question wherever it is saved", async () => {
    const demoApi = await loadWith(board());

    const updated = await demoApi.updateQuestion("q3", { answer_notes: "Ask about equity", is_asked: true });

    expect(updated).toMatchObject({ id: "q3", question: "Salary?", answer_notes: "Ask about equity", is_asked: true });
    expect(savedQuestions(1, 1)[0].is_asked).toBe(true);
    expect(savedQuestions(0, 0).every((item) => !item.is_asked)).toBe(true);
  });

  it("deletes a question wherever it is saved", async () => {
    const demoApi = await loadWith(board());

    await expect(demoApi.deleteQuestion("q3")).resolves.toEqual({ success: true });

    expect(savedQuestions(1, 1)).toEqual([]);
    expect(savedQuestions(0, 0)).toHaveLength(2);
  });

  it("rejects changes to a question that does not exist", async () => {
    const demoApi = await loadWith(board());

    await expect(demoApi.updateQuestion("nope", {})).rejects.toThrow("Interview question not found");
    await expect(demoApi.deleteQuestion("nope")).rejects.toThrow("Interview question not found");
  });
});

describe("demo processes: attachments", () => {
  /**
   * Builds the form data the upload dialog sends.
   * @param {Record<string, string | Blob>} fields - Form fields by name.
   * @returns {FormData} The form data.
   */
  function uploadForm(fields) {
    const form = new FormData();
    Object.entries(fields).forEach(([key, value]) => form.append(key, value));
    return form;
  }

  it("stores the file and records the attachment against the process", async () => {
    const demoApi = await loadWith([makeJob({ stages: [makeStage("s1")] })]);
    const file = new File(["offer"], "offer.pdf", { type: "application/pdf" });

    const attachment = await demoApi.uploadAttachment(uploadForm({ job_id: "job-1", stage_id: "s1", file }));

    expect(attachment).toMatchObject({
      job_id: "job-1",
      stage_id: "s1",
      original_name: "offer.pdf",
      file_size: 5,
      mime_type: "application/pdf",
      created_at: NOW_SECONDS * 1000,
    });
    expect(files.get(attachment.id)).toBeInstanceOf(Blob);
    expect(readStored(KEYS.jobs)[0].attachments.map((item) => item.id)).toEqual([attachment.id]);
  });

  it("names a nameless file and types an untyped one generically", async () => {
    const demoApi = await loadWith([makeJob()]);

    const attachment = await demoApi.uploadAttachment(uploadForm({ job_id: "job-1", file: new File(["x"], "") }));

    expect(attachment).toMatchObject({ original_name: "file", mime_type: "application/octet-stream", stage_id: null });
  });

  it("accepts a file of exactly 50 MiB and rejects anything larger or empty", async () => {
    const demoApi = await loadWith([makeJob()]);
    const sized = (size) => Object.defineProperty(new File(["x"], "big.bin"), "size", { value: size });

    await expect(
      demoApi.uploadAttachment(uploadForm({ job_id: "job-1", file: sized(50 * 1024 * 1024) })),
    ).resolves.toMatchObject({ file_size: 50 * 1024 * 1024 });
    await expect(
      demoApi.uploadAttachment(uploadForm({ job_id: "job-1", file: sized(50 * 1024 * 1024 + 1) })),
    ).rejects.toThrow("Choose a file smaller than 50 MiB.");
    await expect(
      demoApi.uploadAttachment(uploadForm({ job_id: "job-1", file: new File([], "empty.txt") })),
    ).rejects.toThrow("Choose a file smaller than 50 MiB.");
    await expect(demoApi.uploadAttachment(uploadForm({ job_id: "job-1", file: "not a file" }))).rejects.toThrow(
      "Choose a file smaller than 50 MiB.",
    );
    expect(readStored(KEYS.jobs)[0].attachments).toHaveLength(1);
  });

  it("rejects an unknown process or stage without storing anything", async () => {
    const demoApi = await loadWith([makeJob()]);
    const file = new File(["x"], "a.txt");

    await expect(demoApi.uploadAttachment(uploadForm({ job_id: "missing", file }))).rejects.toThrow(
      "Selection process not found",
    );
    await expect(demoApi.uploadAttachment(uploadForm({ job_id: "job-1", stage_id: "missing", file }))).rejects.toThrow(
      "Interview stage not found",
    );
    expect(files.size).toBe(0);
  });

  it("deletes an attachment and its stored file", async () => {
    files.set("att-1", new Blob(["a"]));
    files.set("att-2", new Blob(["b"]));
    const demoApi = await loadWith([
      makeJob({ attachments: [{ id: "att-1" }, { id: "att-2" }] }),
      makeJob({ id: "job-2", order_index: 1, attachments: [{ id: "att-3" }] }),
    ]);

    await expect(demoApi.deleteAttachment("att-1")).resolves.toEqual({ success: true });
    await expect(demoApi.deleteAttachment("att-3")).resolves.toEqual({ success: true });

    expect([...files.keys()]).toEqual(["att-2"]);
    expect(readStored(KEYS.jobs).map((job) => job.attachments.map((item) => item.id))).toEqual([["att-2"], []]);
  });

  it("rejects deleting an attachment that does not exist", async () => {
    const demoApi = await loadWith([makeJob({ attachments: [{ id: "att-1" }] })]);

    await expect(demoApi.deleteAttachment("nope")).rejects.toThrow("Attachment not found");
  });
});
