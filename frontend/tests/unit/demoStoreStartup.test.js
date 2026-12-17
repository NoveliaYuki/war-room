import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildHistoricalDemoJobs, initialJobs } from "../../demo/data/jobs.js";
import { initialTechnologies } from "../../demo/data/technologies.js";
import {
  breakStorage,
  DAY,
  freezeClock,
  KEYS,
  loadStore,
  localDay,
  makeJob,
  makeStage,
  NOW,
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

describe("demo store first load", () => {
  it("serves the bundled sample board and the two sample search periods on a first visit", async () => {
    const { demoApi } = await loadStore();

    const counts = await demoApi.getJobCounts();
    const periods = await demoApi.getSearchPeriods();

    expect(counts.all).toBe(initialJobs.length + buildHistoricalDemoJobs({ periodId: "p", firstOrderIndex: 0 }).length);
    expect(periods.map((period) => [period.id, period.name, period.start_date, period.end_date])).toEqual([
      ["demo-period-current", "Current", "2027-02-15", ""],
      ["demo-period-june-2021", "June 2021", "2021-06-01", "2021-06-30"],
    ]);
    expect(periods.map((period) => period.job_count)).toEqual([initialJobs.length, counts.all - initialJobs.length]);
  });

  it("remembers the seed versions and today's date once the board is loaded", async () => {
    await loadStore();

    expect(window.localStorage.getItem(KEYS.seedVersion)).toBe("8");
    expect(window.localStorage.getItem(KEYS.scheduleDate)).toBe(TODAY);
    expect(window.localStorage.getItem(KEYS.periodSeed)).toBe("3");
    expect(readStored(KEYS.jobs).map((job) => job.id)).toContain("demo-1");
  });

  it("falls back to the bundled samples when the saved board is not valid JSON", async () => {
    window.localStorage.setItem(KEYS.jobs, "{broken");
    const { demoApi } = await loadStore();

    const ids = (await demoApi.getJobs()).map((job) => job.id);

    expect(ids).toEqual(expect.arrayContaining(initialJobs.map((job) => job.id)));
  });

  it("starts the first search period on the same day of the previous month", async () => {
    vi.setSystemTime(new Date(2027, 4, 20, 12));
    const { demoApi } = await loadStore();

    expect((await demoApi.getSearchPeriods())[0].start_date).toBe("2027-04-20");
  });

  it("clamps the first search period start to the end of a shorter previous month", async () => {
    vi.setSystemTime(new Date(2027, 2, 31, 12));
    const { demoApi } = await loadStore();

    expect((await demoApi.getSearchPeriods())[0].start_date).toBe("2027-02-28");
  });
});

describe("demo store with browser storage unavailable", () => {
  it("still serves samples and accepts new records in memory", async () => {
    const restore = breakStorage({ reads: true, writes: true });
    const { demoApi } = await loadStore();

    const created = await demoApi.createJob({ position_title: "Held in memory" });
    const technology = await demoApi.createTechnology({ name: "Zig", aliases: [] });
    const counts = await demoApi.getJobCounts();

    expect((await demoApi.getJob(created.id)).position_title).toBe("Held in memory");
    expect((await demoApi.getTechnologies()).map((item) => item.id)).toContain(technology.id);
    expect(counts.all).toBe(initialJobs.length + 1);
    expect(await demoApi.getCvVersions()).toEqual([]);
    expect(await demoApi.getSearchPeriods()).toEqual([]);
    restore();
  });

  it("keeps working when only saving fails", async () => {
    const restore = breakStorage({ writes: true });
    const { demoApi } = await loadStore();

    await demoApi.createSearchPeriod({ name: "Held", start_date: "2020-01-01", end_date: "2020-12-31" });
    await demoApi.updateJob("demo-1", { company_name: "Renamed" });

    expect((await demoApi.getJob("demo-1")).company_name).toBe("Renamed");
    expect((await demoApi.getSearchPeriods()).map((period) => period.name)).toContain("Held");
    restore();
    expect(window.localStorage.getItem(KEYS.jobs)).toBeNull();
  });
});

describe("demo store upgrade from an older saved board", () => {
  /** Saves a board from before the current seed version. */
  function seedOldBoard(jobs, technologies) {
    window.localStorage.setItem(KEYS.jobs, JSON.stringify(jobs));
    window.localStorage.setItem(KEYS.seedVersion, "5");
    window.localStorage.setItem(KEYS.scheduleDate, TODAY);
    window.localStorage.setItem(KEYS.periodSeed, "3");
    window.localStorage.setItem(KEYS.periods, "[]");
    if (technologies !== undefined) window.localStorage.setItem(KEYS.technologies, technologies);
  }

  it("adds the sample processes introduced since the saved version without duplicating existing ones", async () => {
    const savedSample = { ...makeJob({ id: "demo-10", position_title: "Edited by the visitor" }) };
    seedOldBoard([makeJob(), savedSample]);
    const { demoApi } = await loadStore();

    const jobs = await demoApi.getJobs();

    expect(jobs.map((job) => job.id).sort()).toEqual(["demo-10", "demo-11", "demo-12", "job-1"]);
    expect(jobs.find((job) => job.id === "demo-10").position_title).toBe("Edited by the visitor");
    expect(window.localStorage.getItem(KEYS.seedVersion)).toBe("8");
  });

  it("converts millisecond timestamps to seconds and fills in missing activity and status dates", async () => {
    seedOldBoard([
      makeJob({
        id: "ms",
        status: "ongoing",
        created_at: 1.7e12,
        updated_at: 1.7e12 + 5000,
        status_changed_at: 1.7e12,
        last_activity_at: 1.7e12,
      }),
      makeJob({ id: "gaps", status: "ongoing", created_at: 1_700_000_000, status_changed_at: 0, last_activity_at: 0 }),
      makeJob({ id: "bare", status: "ongoing", created_at: 0, status_changed_at: 0, last_activity_at: 0 }),
    ]);
    const { demoApi } = await loadStore();

    const byId = Object.fromEntries((await demoApi.getJobs()).map((job) => [job.id, job]));

    expect(byId.ms).toMatchObject({
      created_at: 1.7e9,
      updated_at: 1.7e9 + 5,
      status_changed_at: 1.7e9,
      last_activity_at: 1.7e9,
    });
    expect(byId.gaps).toMatchObject({ status_changed_at: 1_700_000_000, last_activity_at: NOW_SECONDS });
    expect(byId.bare).toMatchObject({ status_changed_at: NOW_SECONDS, last_activity_at: NOW_SECONDS });
  });

  it("restores the seeded rejection details and application date for sample processes", async () => {
    const { initialJobs: seeds } = await import("../../demo/data/jobs.js");
    const rejectedSeed = seeds.find((job) => job.automatic_rejection_reason);
    const waitingSeed = seeds.find((job) => job.status === "waiting" && job.application_sent_date);
    seedOldBoard([
      makeJob({
        id: rejectedSeed.id,
        status: "rejected",
        last_activity_at: 0,
        status_changed_at: 0,
        automatic_rejection_reason: "",
      }),
      makeJob({ id: waitingSeed.id, status: "waiting", is_referral: false, application_sent_date: "" }),
    ]);
    const { demoApi } = await loadStore();

    const rejected = await demoApi.getJob(rejectedSeed.id);
    const waiting = await demoApi.getJob(waitingSeed.id);

    expect(rejected.automatic_rejection_reason).toBe(rejectedSeed.automatic_rejection_reason);
    expect(rejected.last_activity_at).toBe(rejectedSeed.last_activity_at);
    expect(rejected.status_changed_at).toBe(rejectedSeed.status_changed_at);
    expect(waiting.application_sent_date).toBe(waitingSeed.application_sent_date);
  });

  it("does not overwrite an application date or referral process with the seeded date", async () => {
    const waitingSeed = initialJobs.find((job) => job.status === "waiting" && job.application_sent_date);
    seedOldBoard([makeJob({ id: waitingSeed.id, status: "waiting", application_sent_date: "2020-05-05" })]);
    const { demoApi } = await loadStore();

    expect((await demoApi.getJob(waitingSeed.id)).application_sent_date).toBe("2020-05-05");
  });

  it("gives saved sample processes without a technology list the seeded one and other processes none", async () => {
    const seeded = initialJobs.find((job) => job.technologies?.length);
    const withoutList = makeJob({ id: seeded.id });
    delete withoutList.technologies;
    const other = makeJob();
    delete other.technologies;
    seedOldBoard([withoutList, other]);
    const { demoApi } = await loadStore();

    expect((await demoApi.getJob(seeded.id)).technologies.map((item) => item.id)).toEqual(
      seeded.technologies.map((item) => item.id),
    );
    expect((await demoApi.getJob("job-1")).technologies).toEqual([]);
  });

  it("adds the catalog technologies introduced since the saved version once", async () => {
    seedOldBoard(
      [makeJob()],
      JSON.stringify([
        { id: "tech-aws", name: "AWS" },
        { id: "tech-mine", name: "Mine" },
      ]),
    );
    const { demoApi } = await loadStore();

    const ids = (await demoApi.getTechnologies()).map((item) => item.id);

    expect(ids).toEqual(["tech-aws", "tech-mine", "tech-terraform"]);
    expect(readStored(KEYS.technologies).map((item) => item.id)).toEqual(ids);
  });

  it.each([
    ["is not a list", JSON.stringify({ id: "tech-aws" })],
    ["is not valid JSON", "{broken"],
  ])("leaves a saved technology catalog that %s alone while upgrading the board", async (_label, saved) => {
    seedOldBoard([makeJob()], saved);
    const { demoApi } = await loadStore();

    const catalog = await demoApi.getTechnologies();

    expect(catalog.map((item) => item.id)).toEqual(initialTechnologies.map((item) => item.id));
    expect(await demoApi.getJobCounts()).toMatchObject({ all: 4 });
  });

  it("seeds the technology catalog when none was saved", async () => {
    seedOldBoard([makeJob()]);
    const { demoApi } = await loadStore();

    expect((await demoApi.getTechnologies()).map((item) => item.name)).toEqual(
      initialTechnologies.map((item) => item.name),
    );
    expect(readStored(KEYS.technologies)).toHaveLength(initialTechnologies.length);
  });
});

describe("demo store waiting processes without activity", () => {
  const THIRTY_DAYS = 30 * DAY;

  it("rejects waiting processes idle for 30 days when the board loads and saves the change", async () => {
    seedSettledStorage({
      jobs: [
        makeJob({ id: "idle", last_activity_at: NOW_SECONDS - THIRTY_DAYS }),
        makeJob({ id: "recent", last_activity_at: NOW_SECONDS - THIRTY_DAYS + 1, order_index: 1 }),
        makeJob({ id: "ongoing", status: "ongoing", last_activity_at: 1, order_index: 2 }),
      ],
    });
    const { demoApi } = await loadStore();

    const byId = Object.fromEntries((await demoApi.getJobs()).map((job) => [job.id, job]));

    expect(byId.idle).toMatchObject({ status: "rejected", status_changed_at: NOW_SECONDS });
    expect(byId.idle.automatic_rejection_reason).toMatch(/30 days/);
    expect(byId.idle.history.at(-1)).toEqual({ occurred_at: NOW_SECONDS, action: "moved to rejected" });
    expect(byId.recent.status).toBe("waiting");
    expect(byId.ongoing.status).toBe("ongoing");
    expect(readStored(KEYS.jobs).find((job) => job.id === "idle").status).toBe("rejected");
  });

  it("leaves the saved board untouched when nothing needs to change on a day it was already loaded", async () => {
    seedSettledStorage({ jobs: [makeJob()] });
    const raw = JSON.stringify([makeJob()], null, 2);
    window.localStorage.setItem(KEYS.jobs, raw);
    await loadStore();

    expect(window.localStorage.getItem(KEYS.jobs)).toBe(raw);
  });

  it("rejects a process that becomes idle while the page stays open, checking once a day", async () => {
    seedSettledStorage({ jobs: [makeJob({ last_activity_at: NOW_SECONDS - THIRTY_DAYS + 3600 })] });
    const { demoApi } = await loadStore();
    expect((await demoApi.getJob("job-1")).status).toBe("waiting");

    vi.advanceTimersByTime(24 * 60 * 60 * 1000);

    expect((await demoApi.getJob("job-1")).status).toBe("rejected");
    expect(readStored(KEYS.jobs)[0].status).toBe("rejected");
  });

  it("does not rewrite the board on a daily check that changes nothing", async () => {
    seedSettledStorage({ jobs: [makeJob()] });
    const { demoApi } = await loadStore();
    window.localStorage.setItem(KEYS.jobs, "sentinel");

    vi.advanceTimersByTime(24 * 60 * 60 * 1000);

    expect(window.localStorage.getItem(KEYS.jobs)).toBe("sentinel");
    expect((await demoApi.getJob("job-1")).status).toBe("waiting");
  });
});

describe("demo store sample meeting dates", () => {
  /** Saves a board last refreshed yesterday so the meeting dates are recalculated on load. */
  function seedStaleSchedule(jobs) {
    seedSettledStorage({ jobs });
    window.localStorage.setItem(KEYS.scheduleDate, "2027-03-14");
  }

  /** Returns the saved stage with the given ID. */
  const savedStage = (id) =>
    readStored(KEYS.jobs)
      .flatMap((job) => job.stages)
      .find((stage) => stage.id === id);

  /** Counts the days from today to a saved meeting date. */
  const daysFromToday = (date) => Math.round((new Date(`${date}T12:00:00`).getTime() - NOW.getTime()) / (DAY * 1000));

  it("puts the first sample's second stage on today and spreads the others around it", async () => {
    seedStaleSchedule([
      makeJob({
        id: "demo-1",
        status: "ongoing",
        stages: [
          makeStage("demo-1-stage-1", { status: "completed", meeting_date: "2020-01-01" }),
          makeStage("demo-1-stage-2", { status: "current", meeting_date: "2020-01-02", meeting_time: "14:30–15:15" }),
          makeStage("demo-1-stage-3", { status: "pending", meeting_date: "2020-01-03" }),
          makeStage("demo-1-stage-4", { status: "pending" }),
        ],
      }),
      makeJob({
        id: "demo-2",
        status: "rejected",
        order_index: 1,
        stages: [makeStage("demo-2-stage-1", { status: "pending", meeting_date: "2020-01-04" })],
      }),
      makeJob({ id: "private", order_index: 2, stages: [makeStage("private-stage", { meeting_date: "2020-01-05" })] }),
    ]);
    await loadStore();

    expect(savedStage("demo-1-stage-2")).toMatchObject({
      meeting_date: TODAY,
      meeting_time: "14:30–15:15",
      scheduled_at: new Date(`${TODAY}T14:30:00`).getTime(),
    });
    expect(daysFromToday(savedStage("demo-1-stage-1").meeting_date)).toBeLessThanOrEqual(-1);
    expect(daysFromToday(savedStage("demo-1-stage-1").meeting_date)).toBeGreaterThanOrEqual(-30);
    expect(daysFromToday(savedStage("demo-1-stage-3").meeting_date)).toBeGreaterThanOrEqual(1);
    expect(daysFromToday(savedStage("demo-1-stage-3").meeting_date)).toBeLessThanOrEqual(30);
    expect(daysFromToday(savedStage("demo-2-stage-1").meeting_date)).toBeLessThanOrEqual(-1);
    expect(savedStage("demo-1-stage-4").meeting_date).toBeNull();
    expect(savedStage("private-stage").meeting_date).toBe("2020-01-05");
    expect(window.localStorage.getItem(KEYS.scheduleDate)).toBe(TODAY);
  });

  it.each([
    [
      "the current stage",
      [makeStage("demo-5-a"), makeStage("demo-5-b", { status: "current", meeting_date: "2020-01-02" })],
      "demo-5-b",
    ],
    [
      "the first stage with a meeting",
      [makeStage("demo-5-a"), makeStage("demo-5-b", { meeting_date: "2020-01-02" })],
      "demo-5-b",
    ],
    ["the first stage", [makeStage("demo-5-a"), makeStage("demo-5-b")], "demo-5-a"],
  ])("falls back to %s for today's meeting when the first sample is missing", async (_label, stages, expectedId) => {
    seedStaleSchedule([makeJob({ id: "demo-5", status: "ongoing", stages })]);
    await loadStore();

    expect(savedStage(expectedId).meeting_date).toBe(TODAY);
  });

  it("skips samples that have no stages", async () => {
    const job = makeJob({ id: "demo-7" });
    delete job.stages;
    seedStaleSchedule([job]);
    const { demoApi } = await loadStore();

    expect(await demoApi.getJobCounts()).toMatchObject({ all: 1 });
    expect(readStored(KEYS.jobs)[0]).not.toHaveProperty("stages");
  });
});

describe("demo store search period seeding", () => {
  it("assigns the sample processes to the current period and the 2021 history to its own period", async () => {
    const { demoApi } = await loadStore();

    const jobs = await demoApi.getJobs();

    expect(
      jobs
        .filter((job) => job.id.startsWith("demo-period-june-2021-"))
        .every((job) => job.search_period_id === "demo-period-june-2021"),
    ).toBe(true);
    expect(
      jobs
        .filter((job) => !job.id.startsWith("demo-period-june-2021-"))
        .every((job) => job.search_period_id === "demo-period-current"),
    ).toBe(true);
  });

  it("restores the sample periods and rebuilds the 2021 history after an older version", async () => {
    seedSettledStorage({
      jobs: [...initialJobs.map((job) => structuredClone(job)), makeJob({ id: "demo-period-june-2021-stale" })],
      periods: [
        { id: "demo-period-current", name: "Renamed", start_date: "2020-01-01", end_date: "2020-02-01" },
        { id: "demo-period-june-2021", name: "Old", start_date: "2020-03-01", end_date: "" },
      ],
    });
    window.localStorage.setItem(KEYS.periodSeed, "2");
    const { demoApi } = await loadStore();

    const periods = await demoApi.getSearchPeriods();
    const ids = (await demoApi.getJobs()).map((job) => job.id);

    expect(periods.map((period) => [period.name, period.start_date, period.end_date])).toEqual([
      ["Current", "2027-02-15", ""],
      ["June 2021", "2021-06-01", "2021-06-30"],
    ]);
    expect(ids).not.toContain("demo-period-june-2021-stale");
    expect(ids.filter((id) => id.startsWith("demo-period-june-2021-"))).toHaveLength(periods[1].job_count);
    expect(periods[1].job_count).toBeGreaterThan(0);
    expect(window.localStorage.getItem(KEYS.periodSeed)).toBe("3");
  });

  it("keeps the visitor's own periods and processes when the sample periods are not saved", async () => {
    const own = { id: "own", name: "Mine", start_date: "2026-01-01", end_date: "2026-06-30" };
    seedSettledStorage({
      jobs: initialJobs.map((job) => ({ ...structuredClone(job), search_period_id: "own" })),
      periods: [own],
    });
    window.localStorage.setItem(KEYS.periodSeed, "2");
    const { demoApi } = await loadStore();

    expect((await demoApi.getSearchPeriods()).map((period) => period.id)).toEqual(["own"]);
    expect((await demoApi.getJobs()).every((job) => job.search_period_id === "own")).toBe(true);
    expect(window.localStorage.getItem(KEYS.periodSeed)).toBe("3");
  });

  it("does not create sample periods for a board that is missing sample processes", async () => {
    seedSettledStorage({ jobs: [makeJob()] });
    window.localStorage.setItem(KEYS.periodSeed, "2");
    const { demoApi } = await loadStore();

    expect(await demoApi.getSearchPeriods()).toEqual([]);
    expect(window.localStorage.getItem(KEYS.periodSeed)).toBe("3");
  });

  it("does not seed again once the current version was seeded", async () => {
    seedSettledStorage({ jobs: initialJobs.map((job) => structuredClone(job)) });
    const { demoApi } = await loadStore();

    expect(await demoApi.getSearchPeriods()).toEqual([]);
  });

  it.each([
    ["is not valid JSON", "{broken"],
    ["is not a list", JSON.stringify({ id: "x" })],
  ])("starts without periods when the saved periods %s", async (_label, saved) => {
    seedSettledStorage({ jobs: [makeJob()] });
    window.localStorage.setItem(KEYS.periods, saved);
    const { demoApi } = await loadStore();

    expect(await demoApi.getSearchPeriods()).toEqual([]);
  });
});

describe("demo store keeps process dates inside their search period", () => {
  const period = { id: "p1", name: "January", start_date: "2027-01-01", end_date: "2027-01-31" };
  const noon = (day) => Math.floor(new Date(`${day}T12:00:00`).getTime() / 1000);

  it("moves application and status dates that fall outside the period back inside it", async () => {
    seedSettledStorage({
      periods: [period],
      jobs: [
        makeJob({
          id: "early",
          search_period_id: "p1",
          application_sent_date: "2026-12-25",
          status_changed_at: noon("2027-01-10"),
        }),
        makeJob({
          id: "late",
          search_period_id: "p1",
          application_sent_date: "2027-02-10",
          status_changed_at: noon("2027-03-01"),
        }),
        makeJob({
          id: "malformed",
          search_period_id: "p1",
          application_sent_date: "soon",
          status_changed_at: noon("2026-12-01"),
        }),
        makeJob({
          id: "untouched",
          search_period_id: "p1",
          application_sent_date: "2027-01-15",
          status_changed_at: noon("2027-01-20"),
        }),
      ],
    });
    const { demoApi } = await loadStore();

    const byId = Object.fromEntries((await demoApi.getJobs()).map((job) => [job.id, job]));

    expect(byId.early.application_sent_date).toBe("2027-01-01");
    expect(byId.late).toMatchObject({ application_sent_date: "2027-01-31", status_changed_at: noon("2027-01-31") });
    expect(byId.malformed).toMatchObject({
      application_sent_date: "2027-01-01",
      status_changed_at: noon("2027-01-01"),
    });
    expect(byId.untouched).toMatchObject({
      application_sent_date: "2027-01-15",
      status_changed_at: noon("2027-01-20"),
    });
    expect(readStored(KEYS.jobs).find((job) => job.id === "late").application_sent_date).toBe("2027-01-31");
  });

  it("treats a missing status date as the period start and leaves processes of unknown periods alone", async () => {
    seedSettledStorage({
      periods: [period],
      jobs: [
        makeJob({ id: "no-status-date", search_period_id: "p1", status_changed_at: 0 }),
        makeJob({ id: "orphan", search_period_id: "gone", application_sent_date: "1999-01-01", status_changed_at: 5 }),
      ],
    });
    const { demoApi } = await loadStore();

    const byId = Object.fromEntries((await demoApi.getJobs()).map((job) => [job.id, job]));

    expect(byId["no-status-date"].status_changed_at).toBe(0);
    expect(byId.orphan).toMatchObject({ application_sent_date: "1999-01-01", status_changed_at: 5 });
  });

  it("allows an ongoing period to accept any later date", async () => {
    seedSettledStorage({
      periods: [{ ...period, id: "open", end_date: "" }],
      jobs: [
        makeJob({
          search_period_id: "open",
          application_sent_date: "2030-01-01",
          status_changed_at: noon("2030-01-01"),
        }),
      ],
    });
    const { demoApi } = await loadStore();

    expect((await demoApi.getJob("job-1")).application_sent_date).toBe("2030-01-01");
  });

  it("keeps the current sample period starting one month before today and still open", async () => {
    seedSettledStorage({
      periods: [{ id: "demo-period-current", name: "Current", start_date: "2001-01-01", end_date: "2001-12-31" }],
    });
    const { demoApi } = await loadStore();

    expect(await demoApi.getSearchPeriods()).toEqual([
      expect.objectContaining({ start_date: "2027-02-15", end_date: "" }),
    ]);
  });
});

describe("demo data reset", () => {
  it("restores the bundled samples and clears saved CV versions, logos and attachment files", async () => {
    window.localStorage.setItem(KEYS.cvVersions, JSON.stringify([{ id: "cv-1", version_number: 1 }]));
    window.localStorage.setItem(KEYS.nextCvVersion, "4");
    window.localStorage.setItem(KEYS.logos, JSON.stringify({ "demo-1": "data:image/png;base64,AAAA" }));
    files.set("attachment-1", new Blob(["x"]));
    const { demoApi, resetDemoData } = await loadStore();
    expect(demoApi.getCompanyLogoUrl("Stripe", "", "demo-1")).toBe("data:image/png;base64,AAAA");
    await demoApi.createJob({ position_title: "Added by the visitor" });
    await demoApi.deleteJob("demo-1");

    await resetDemoData();

    const ids = readStored(KEYS.jobs).map((job) => job.id);
    expect(ids).toEqual(initialJobs.map((job) => job.id));
    expect((await demoApi.getJobs()).map((job) => job.id).sort()).toEqual([...ids].sort());
    expect(window.localStorage.getItem(KEYS.cvVersions)).toBeNull();
    expect(window.localStorage.getItem(KEYS.nextCvVersion)).toBeNull();
    expect(window.localStorage.getItem(KEYS.logos)).toBeNull();
    expect(files.size).toBe(0);
    expect(demoApi.getCompanyLogoUrl("Stripe", "", "demo-1")).toBe("/demo/assets/logos/stripe.svg");
  });
});
