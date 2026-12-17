/**
 * @fileoverview Unit tests for the demo store's search periods and technology catalog.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  freezeClock,
  KEYS,
  loadStore,
  makeJob,
  NOW_SECONDS,
  readStored,
  seedSettledStorage,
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
  { id: "tech-b", name: "Beta Tool", aliases: ["B", "Beta-Tool"] },
];

/**
 * Loads the store over a settled board.
 * @param {Record<string, unknown>} [data] - Saved board fields to add to the technology catalog.
 * @returns {Promise<any>} The store's API.
 */
async function loadWith(data = {}) {
  seedSettledStorage({ technologies: catalog, ...data });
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

describe("demo search periods", () => {
  const january = { id: "p-jan", name: "January", start_date: "2027-01-01", end_date: "2027-01-31" };
  const march = { id: "p-mar", name: "March", start_date: "2027-03-01", end_date: "" };
  const inDay = (day) => Math.floor(new Date(`${day}T12:00:00`).getTime() / 1000);

  it("lists periods newest first with the number of processes in each", async () => {
    const demoApi = await loadWith({
      periods: [january, march],
      jobs: [
        makeJob({ search_period_id: "p-jan" }),
        makeJob({ id: "j2", search_period_id: "p-mar" }),
        makeJob({ id: "j3", search_period_id: "p-mar" }),
      ],
    });

    const periods = await demoApi.getSearchPeriods();

    expect(periods.map((period) => [period.id, period.job_count])).toEqual([
      ["p-mar", 2],
      ["p-jan", 1],
    ]);
  });

  it("shows the sample period names in the requested language and leaves the visitor's names alone", async () => {
    const demoApi = await loadWith({
      periods: [
        { id: "demo-period-june-2021", name: "June 2021", start_date: "2021-06-01", end_date: "2021-06-30" },
        january,
      ],
    });

    expect((await demoApi.getSearchPeriods({ language: "es" })).map((period) => period.name)).toEqual([
      "January",
      "Junio de 2021",
    ]);
  });

  it("creates a period, trims its name and saves it", async () => {
    const demoApi = await loadWith();

    const created = await demoApi.createSearchPeriod({
      name: "  Spring  ",
      start_date: "2027-03-01",
      end_date: "2027-05-31",
    });

    expect(created).toMatchObject({
      name: "Spring",
      start_date: "2027-03-01",
      end_date: "2027-05-31",
      created_at: NOW_SECONDS,
      updated_at: NOW_SECONDS,
    });
    expect(created.id).toMatch(/^demo-period-/);
    expect(readStored(KEYS.periods)).toEqual([created]);
  });

  it("assigns unassigned processes created inside the new period and no others", async () => {
    const demoApi = await loadWith({
      jobs: [
        makeJob({ id: "inside", created_at: inDay("2027-02-10") }),
        makeJob({ id: "edge", created_at: inDay("2027-02-28") }),
        makeJob({ id: "before", created_at: inDay("2027-01-31") }),
        makeJob({ id: "after", created_at: inDay("2027-03-01") }),
        makeJob({ id: "assigned", created_at: inDay("2027-02-10"), search_period_id: "elsewhere" }),
        makeJob({ id: "undated", created_at: 0 }),
      ],
    });

    const period = await demoApi.createSearchPeriod({
      name: "February",
      start_date: "2027-02-01",
      end_date: "2027-02-28",
    });

    const byId = Object.fromEntries(readStored(KEYS.jobs).map((job) => [job.id, job.search_period_id]));
    expect(byId).toEqual({
      inside: period.id,
      edge: period.id,
      before: undefined,
      after: undefined,
      assigned: "elsewhere",
      undated: undefined,
    });
  });

  it("assigns unassigned processes created after an open-ended period starts", async () => {
    const demoApi = await loadWith({
      jobs: [
        makeJob({ id: "late", created_at: inDay("2030-01-01") }),
        makeJob({ id: "early", created_at: inDay("2026-01-01") }),
      ],
    });

    const period = await demoApi.createSearchPeriod({ name: "Open", start_date: "2027-01-01", end_date: "" });

    expect(readStored(KEYS.jobs).map((job) => job.search_period_id)).toEqual([period.id, undefined]);
  });

  it.each([
    ["a missing name", { name: "", start_date: "2027-01-01", end_date: "" }],
    ["a blank name", { name: "   ", start_date: "2027-01-01", end_date: "" }],
    ["a name over 100 characters", { name: "x".repeat(101), start_date: "2027-01-01", end_date: "" }],
    ["a missing start date", { name: "A", start_date: "", end_date: "" }],
    ["a start date in the wrong format", { name: "A", start_date: "2027-1-1", end_date: "" }],
    ["a start date that is not on the calendar", { name: "A", start_date: "2027-02-30", end_date: "" }],
    ["an end date that is not on the calendar", { name: "A", start_date: "2027-01-01", end_date: "2027-13-01" }],
    ["an end date before the start", { name: "A", start_date: "2027-02-01", end_date: "2027-01-31" }],
  ])("rejects %s", async (_label, payload) => {
    const demoApi = await loadWith();

    await expect(demoApi.createSearchPeriod(payload)).rejects.toThrow(
      "Enter a name, a valid start date, and an optional valid end date.",
    );
    expect(await demoApi.getSearchPeriods()).toEqual([]);
  });

  it("accepts a name of exactly 100 characters and a one-day period", async () => {
    const demoApi = await loadWith();

    const created = await demoApi.createSearchPeriod({
      name: "x".repeat(100),
      start_date: "2027-02-01",
      end_date: "2027-02-01",
    });

    expect(created.name).toHaveLength(100);
  });

  it.each([
    ["overlaps its first day", "2026-12-01", "2027-01-01"],
    ["sits inside it", "2027-01-10", "2027-01-20"],
    ["overlaps its last day", "2027-01-31", "2027-02-10"],
    ["has no end and starts before it", "2026-01-01", ""],
  ])("rejects a period that %s", async (_label, start, end) => {
    const demoApi = await loadWith({ periods: [january] });

    await expect(demoApi.createSearchPeriod({ name: "New", start_date: start, end_date: end })).rejects.toThrow(
      "Search period dates overlap an existing period.",
    );
    expect(await demoApi.getSearchPeriods()).toHaveLength(1);
  });

  it("accepts periods that sit right next to an existing one", async () => {
    const demoApi = await loadWith({ periods: [january] });

    await demoApi.createSearchPeriod({ name: "Before", start_date: "2026-12-01", end_date: "2026-12-31" });
    await demoApi.createSearchPeriod({ name: "After", start_date: "2027-02-01", end_date: "" });

    expect((await demoApi.getSearchPeriods()).map((period) => period.name)).toEqual(["After", "January", "Before"]);
  });

  it("rejects a period that overlaps an open-ended one", async () => {
    const demoApi = await loadWith({ periods: [march] });

    await expect(
      demoApi.createSearchPeriod({ name: "Later", start_date: "2030-01-01", end_date: "2030-02-01" }),
    ).rejects.toThrow("overlap");
  });

  it("updates a period without treating its own dates as an overlap", async () => {
    const demoApi = await loadWith({ periods: [january], jobs: [makeJob({ created_at: inDay("2027-01-15") })] });

    const updated = await demoApi.updateSearchPeriod("p-jan", {
      name: " Winter ",
      start_date: "2027-01-01",
      end_date: "2027-02-15",
    });

    expect(updated).toMatchObject({ id: "p-jan", name: "Winter", end_date: "2027-02-15", updated_at: NOW_SECONDS });
    expect(readStored(KEYS.periods)[0].name).toBe("Winter");
    expect(readStored(KEYS.jobs)[0].search_period_id).toBe("p-jan");
  });

  it("rejects an update that collides with another period or is invalid, or targets an unknown period", async () => {
    const demoApi = await loadWith({ periods: [january, march] });

    await expect(
      demoApi.updateSearchPeriod("p-jan", { name: "J", start_date: "2027-01-01", end_date: "2027-03-05" }),
    ).rejects.toThrow("overlap");
    await expect(
      demoApi.updateSearchPeriod("p-jan", { name: "", start_date: "2027-01-01", end_date: "2027-01-31" }),
    ).rejects.toThrow("Enter a name");
    await expect(
      demoApi.updateSearchPeriod("nope", { name: "N", start_date: "2020-01-01", end_date: "" }),
    ).rejects.toThrow("Search period not found");
    expect(readStored(KEYS.periods)[0]).toMatchObject({ name: "January", end_date: "2027-01-31" });
  });

  it("deletes a period and unassigns its processes", async () => {
    const demoApi = await loadWith({
      periods: [january, march],
      jobs: [makeJob({ search_period_id: "p-jan" }), makeJob({ id: "j2", search_period_id: "p-mar" })],
    });

    await expect(demoApi.deleteSearchPeriod("p-jan")).resolves.toEqual({ success: true });

    expect((await demoApi.getSearchPeriods()).map((period) => period.id)).toEqual(["p-mar"]);
    expect(readStored(KEYS.jobs).map((job) => job.search_period_id)).toEqual([null, "p-mar"]);
    expect(readStored(KEYS.periods).map((period) => period.id)).toEqual(["p-mar"]);
  });

  it("rejects deleting an unknown period", async () => {
    const demoApi = await loadWith({ periods: [january] });

    await expect(demoApi.deleteSearchPeriod("nope")).rejects.toThrow("Search period not found");
  });
});

describe("demo technologies", () => {
  const assigned = () => [
    makeJob({ id: "j1", technologies: [{ id: "tech-a", name: "Alpha" }] }),
    makeJob({
      id: "j2",
      order_index: 1,
      technologies: [
        { id: "tech-a", name: "Alpha" },
        { id: "tech-b", name: "Beta Tool" },
      ],
    }),
  ];

  it("lists each technology with the processes that use it", async () => {
    const demoApi = await loadWith({ jobs: assigned() });

    const technologies = await demoApi.getTechnologies();

    expect(technologies.map((item) => [item.id, item.jobs.map((job) => job.id)])).toEqual([
      ["tech-a", ["j1", "j2"]],
      ["tech-b", ["j2"]],
    ]);
    expect(technologies[0].jobs[0]).toEqual({ id: "j1", company_name: "Acme", position_title: "Engineer" });
  });

  it("shows the catalog's current name and aliases on a process", async () => {
    const demoApi = await loadWith({
      jobs: [
        makeJob({
          technologies: [
            { id: "tech-b", name: "Stale name" },
            { id: "removed", name: "Removed" },
          ],
        }),
      ],
    });

    expect((await demoApi.getJob("job-1")).technologies).toEqual([
      { id: "tech-b", name: "Beta Tool", aliases: ["B", "Beta-Tool"] },
      { id: "removed", name: "Removed", aliases: [] },
    ]);
  });

  it("creates a technology with trimmed, de-duplicated aliases and saves the catalog", async () => {
    const demoApi = await loadWith();

    const created = await demoApi.createTechnology({ name: "  Rust ", aliases: [" rs ", "", "rs", "rustlang"] });

    expect(created).toMatchObject({ name: "Rust", aliases: ["rs", "rustlang"] });
    expect(created.id).toMatch(/^tech-/);
    expect(readStored(KEYS.technologies).map((item) => item.name)).toEqual(["Alpha", "Beta Tool", "Rust"]);
  });

  it("creates a technology without aliases", async () => {
    const demoApi = await loadWith();

    expect((await demoApi.createTechnology({ name: "Zig" })).aliases).toEqual([]);
  });

  it.each([
    ["no name", { name: "", aliases: [] }],
    ["a blank name", { name: "  ", aliases: [] }],
    ["a name over 80 characters", { name: "x".repeat(81), aliases: [] }],
    ["more than 20 aliases", { name: "Many", aliases: Array.from({ length: 21 }, (_, index) => `alias-${index}`) }],
    ["an alias over 80 characters", { name: "Long", aliases: ["y".repeat(81)] }],
  ])("rejects %s", async (_label, payload) => {
    const demoApi = await loadWith();

    await expect(demoApi.createTechnology(payload)).rejects.toThrow(
      "Enter a technology name up to 80 characters and no more than 20 aliases.",
    );
    expect(await demoApi.getTechnologies()).toHaveLength(2);
  });

  it("accepts a name of 80 characters and exactly 20 aliases", async () => {
    const demoApi = await loadWith();

    const created = await demoApi.createTechnology({
      name: "x".repeat(80),
      aliases: Array.from({ length: 20 }, (_, index) => `a${index}`),
    });

    expect(created.aliases).toHaveLength(20);
  });

  it.each([
    ["an alias repeating the name", { name: "Rust", aliases: ["rust"] }],
    ["an alias differing only in spacing and case", { name: "Rust", aliases: ["Go Lang", "go   LANG"] }],
  ])("rejects %s", async (_label, payload) => {
    const demoApi = await loadWith();

    await expect(demoApi.createTechnology(payload)).rejects.toThrow("Technology names and aliases must be unique.");
  });

  it.each([
    ["name", { name: "alpha", aliases: [] }],
    ["alias", { name: "B", aliases: [] }],
    ["name matching an alias", { name: "Rust", aliases: ["beta   tool"] }],
  ])("rejects a technology whose %s already exists in the catalog", async (_label, payload) => {
    const demoApi = await loadWith();

    await expect(demoApi.createTechnology(payload)).rejects.toThrow(
      "That technology name or alias already exists in the catalog.",
    );
  });

  it("renames a technology everywhere it is used and allows keeping its own terms", async () => {
    const demoApi = await loadWith({ jobs: assigned() });

    const updated = await demoApi.updateTechnology("tech-a", { name: "Alpha Prime", aliases: ["A'"] });
    const unchanged = await demoApi.updateTechnology("tech-b", { name: "Beta Tool", aliases: ["B"] });

    expect(updated).toEqual({ id: "tech-a", name: "Alpha Prime", aliases: ["A'"] });
    expect(unchanged.aliases).toEqual(["B"]);
    expect(readStored(KEYS.jobs).map((job) => job.technologies.map((item) => item.name))).toEqual([
      ["Alpha Prime"],
      ["Alpha Prime", "Beta Tool"],
    ]);
    expect(readStored(KEYS.technologies)[0].name).toBe("Alpha Prime");
  });

  it("rejects renaming a technology to another's term, and unknown technologies", async () => {
    const demoApi = await loadWith();

    await expect(demoApi.updateTechnology("tech-a", { name: "Beta Tool", aliases: [] })).rejects.toThrow(
      "already exists",
    );
    await expect(demoApi.updateTechnology("tech-a", { name: "" })).rejects.toThrow("Enter a technology name");
    await expect(demoApi.updateTechnology("nope", { name: "X" })).rejects.toThrow("Technology not found");
    expect((await demoApi.getTechnologies())[0].name).toBe("Alpha");
  });

  it("removes a technology from every process and reports how many were changed", async () => {
    const demoApi = await loadWith({ jobs: assigned() });

    await expect(demoApi.removeTechnologyAssignments("tech-a")).resolves.toEqual({ removed: 2 });

    expect(readStored(KEYS.jobs).map((job) => job.technologies.map((item) => item.id))).toEqual([[], ["tech-b"]]);
    await expect(demoApi.removeTechnologyAssignments("tech-a")).resolves.toEqual({ removed: 0 });
    await expect(demoApi.removeTechnologyAssignments("nope")).rejects.toThrow("Technology not found");
  });

  it("tolerates processes saved without a technology list when removing assignments", async () => {
    const bare = makeJob();
    delete bare.technologies;
    const demoApi = await loadWith({ jobs: [bare] });

    await expect(demoApi.removeTechnologyAssignments("tech-a")).resolves.toEqual({ removed: 0 });
  });

  it("deletes an unused technology but refuses one that processes still use", async () => {
    const demoApi = await loadWith({ jobs: assigned() });

    await expect(demoApi.deleteTechnology("tech-a")).rejects.toThrow(
      "Technology is assigned to one or more processes; remove its assignments first.",
    );
    await expect(demoApi.deleteTechnology("nope")).rejects.toThrow("Technology not found");
    await demoApi.removeTechnologyAssignments("tech-a");
    await expect(demoApi.deleteTechnology("tech-a")).resolves.toEqual({ success: true });

    expect((await demoApi.getTechnologies()).map((item) => item.id)).toEqual(["tech-b"]);
    expect(readStored(KEYS.technologies).map((item) => item.id)).toEqual(["tech-b"]);
  });
});

describe("demo job import preview", () => {
  it("suggests catalog technologies named in pasted text, as whole words only", async () => {
    const demoApi = await loadWith();

    const preview = await demoApi.previewJobImport({
      url: "",
      description: "We use ALPHA, and beta tool daily; Alphabet is unrelated.",
    });

    expect(preview).toEqual({
      technologies: [
        { id: "tech-a", name: "Alpha", aliases: [], recommended: true },
        { id: "tech-b", name: "Beta Tool", aliases: ["B", "Beta-Tool"], recommended: true },
      ],
    });
  });

  it("suggests nothing when no catalog technology is named", async () => {
    const demoApi = await loadWith();

    expect(await demoApi.previewJobImport({ url: "", description: "Plain text" })).toEqual({ technologies: [] });
  });

  it("refuses to fetch LinkedIn links and asks for the posting to be pasted", async () => {
    const demoApi = await loadWith();

    const failure = await demoApi
      .previewJobImport({ url: "https://www.LinkedIn.com/jobs/view/1", description: "" })
      .catch((error) => error);

    expect(failure.message).toBe("This site does not allow automatic imports.");
    expect(failure.code).toBe("paste_required");
  });

  it("builds a sample draft for any other link, with technologies from the sample text", async () => {
    seedSettledStorage({
      technologies: [
        { id: "tech-python", name: "Python", aliases: [] },
        { id: "tech-go", name: "Go", aliases: [] },
      ],
    });
    const { demoApi } = await loadStore();

    const preview = await demoApi.previewJobImport({ url: "https://example.test/careers/1", description: "ignored" });

    expect(preview.draft).toMatchObject({
      position_title: "Senior Platform Engineer",
      company_name: "Demo Company",
      job_post_url: "https://example.test/careers/1",
      work_arrangement: "remote",
      employment_type: "permanent",
      salary_min: 70000,
      salary_max: 90000,
      salary_currency: "EUR",
      source: "demo",
      warnings: [],
    });
    expect(preview.technologies.map((item) => item.name)).toEqual(["Python"]);
  });

  it("writes the sample draft in the interface language", async () => {
    window.localStorage.setItem("war-room.language", "es");
    seedSettledStorage({ technologies: catalog });
    const { demoApi } = await loadStore();

    expect(
      (await demoApi.previewJobImport({ url: "https://example.test/1", description: "" })).draft.position_title,
    ).toBe("Ingeniero/a de plataforma sénior");
  });
});

describe("demo CV library", () => {
  const cv = (name, content, type = "application/pdf") => new File([content], name, { type });
  const SHA_ABC = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";

  it("stores an uploaded CV with its fingerprint and numbers versions from one", async () => {
    const demoApi = await loadWith();

    const record = await demoApi.uploadCvVersion(cv("resume.pdf", "abc"));

    expect(record).toMatchObject({
      version_number: 1,
      original_name: "resume.pdf",
      file_size: 3,
      mime_type: "application/pdf",
      sha256: SHA_ABC,
      uploaded_at: NOW_SECONDS,
    });
    expect(record.stored_file_id).toBe(record.id);
    expect(files.get(record.id)).toBeInstanceOf(Blob);
    expect(readStored(KEYS.cvVersions)).toEqual([record]);
    expect(window.localStorage.getItem(KEYS.nextCvVersion)).toBe("2");
  });

  it("names and types an upload that has neither", async () => {
    const demoApi = await loadWith();

    const record = await demoApi.uploadCvVersion(new File(["abc"], "", { type: "" }));

    expect(record).toMatchObject({ original_name: "CV.pdf", mime_type: "application/pdf" });
  });

  it("rejects an empty upload or something that is not a file", async () => {
    const demoApi = await loadWith();

    await expect(demoApi.uploadCvVersion(cv("empty.pdf", ""))).rejects.toThrow("Choose a non-empty CV file.");
    await expect(demoApi.uploadCvVersion(/** @type {any} */ ("text"))).rejects.toThrow("Choose a non-empty CV file.");
    expect(files.size).toBe(0);
  });

  it("lists versions newest first and hands out copies", async () => {
    const demoApi = await loadWith();
    const first = await demoApi.uploadCvVersion(cv("one.pdf", "one"));
    const second = await demoApi.uploadCvVersion(cv("two.pdf", "two"));

    const versions = await demoApi.getCvVersions();
    versions[0].original_name = "changed";

    expect(versions.map((version) => version.id)).toEqual([second.id, first.id]);
    expect((await demoApi.getCvVersions())[0].original_name).toBe("two.pdf");
  });

  it("never reuses a version number below the saved counter or the highest saved version", async () => {
    window.localStorage.setItem(
      KEYS.cvVersions,
      JSON.stringify([
        { id: "old", version_number: 7 },
        { id: "odd", version_number: "x" },
      ]),
    );
    window.localStorage.setItem(KEYS.nextCvVersion, "3");
    const demoApi = await loadWith();

    const record = await demoApi.uploadCvVersion(cv("a.pdf", "a"));

    expect(record.version_number).toBe(8);
  });

  it("continues from a saved counter that is ahead of the saved versions", async () => {
    window.localStorage.setItem(KEYS.nextCvVersion, "12");
    const demoApi = await loadWith();

    expect((await demoApi.uploadCvVersion(cv("a.pdf", "a"))).version_number).toBe(12);
  });

  it.each([["not a number"], ["2.5"], ["-4"]])("ignores a saved counter of %s", async (saved) => {
    window.localStorage.setItem(KEYS.nextCvVersion, saved);
    const demoApi = await loadWith();

    expect((await demoApi.uploadCvVersion(cv("a.pdf", "a"))).version_number).toBe(1);
  });

  it.each([
    ["is not valid JSON", "{broken"],
    ["is not a list", JSON.stringify({ id: "x" })],
  ])("starts an empty library when the saved versions %s", async (_label, saved) => {
    window.localStorage.setItem(KEYS.cvVersions, saved);
    const demoApi = await loadWith();

    expect(await demoApi.getCvVersions()).toEqual([]);
  });

  it("shares one stored file between versions with identical content", async () => {
    const demoApi = await loadWith();
    const first = await demoApi.uploadCvVersion(cv("a.pdf", "same"));

    const second = await demoApi.uploadCvVersion(cv("b.pdf", "same"));

    expect(second.stored_file_id).toBe(first.id);
    expect(files.size).toBe(1);
  });

  it("shares the stored file of an older version that predates stored file IDs", async () => {
    const demoApi = await loadWith();
    const first = await demoApi.uploadCvVersion(cv("a.pdf", "same"));
    window.localStorage.setItem(KEYS.cvVersions, JSON.stringify([{ ...first, stored_file_id: undefined }]));

    const second = await demoApi.uploadCvVersion(cv("b.pdf", "same"));

    expect(second.stored_file_id).toBe(first.id);
  });

  it("downloads the stored file of a version", async () => {
    const demoApi = await loadWith();
    const record = await demoApi.uploadCvVersion(cv("a.pdf", "abc"));

    const blob = await demoApi.downloadCvVersion(record.id);

    expect(blob).toBe(files.get(record.id));
  });

  it("downloads through the version ID for versions saved before stored file IDs existed", async () => {
    files.set("legacy", new Blob(["old"]));
    window.localStorage.setItem(KEYS.cvVersions, JSON.stringify([{ id: "legacy", version_number: 1 }]));
    const demoApi = await loadWith();

    expect(await demoApi.downloadCvVersion("legacy")).toBe(files.get("legacy"));
  });

  it("rejects downloading an unknown version or one whose file is missing", async () => {
    const demoApi = await loadWith();
    const record = await demoApi.uploadCvVersion(cv("a.pdf", "abc"));
    files.clear();

    await expect(demoApi.downloadCvVersion("nope")).rejects.toThrow("CV version not found");
    await expect(demoApi.downloadCvVersion(record.id)).rejects.toThrow("CV version not found");
  });

  it("deletes a version and its file when nothing else uses the file", async () => {
    const demoApi = await loadWith();
    const record = await demoApi.uploadCvVersion(cv("a.pdf", "abc"));

    await expect(demoApi.deleteCvVersion(record.id)).resolves.toEqual({ success: true });

    expect(files.size).toBe(0);
    expect(readStored(KEYS.cvVersions)).toEqual([]);
  });

  it("keeps the shared file while another version still uses it", async () => {
    const demoApi = await loadWith();
    const first = await demoApi.uploadCvVersion(cv("a.pdf", "same"));
    const second = await demoApi.uploadCvVersion(cv("b.pdf", "same"));

    await demoApi.deleteCvVersion(second.id);
    expect(files.has(first.id)).toBe(true);
    await demoApi.deleteCvVersion(first.id);

    expect(files.size).toBe(0);
  });

  it("deletes the file of a version saved before stored file IDs existed", async () => {
    files.set("legacy", new Blob(["old"]));
    window.localStorage.setItem(KEYS.cvVersions, JSON.stringify([{ id: "legacy", version_number: 1 }]));
    const demoApi = await loadWith();

    await demoApi.deleteCvVersion("legacy");

    expect(files.size).toBe(0);
  });

  it("refuses to delete a version assigned to a process or one that does not exist", async () => {
    const version = { id: "cv-1", version_number: 1, stored_file_id: "cv-1" };
    window.localStorage.setItem(KEYS.cvVersions, JSON.stringify([version]));
    files.set("cv-1", new Blob(["x"]));
    const demoApi = await loadWith({ jobs: [makeJob({ selected_cv_version: version })] });

    await expect(demoApi.deleteCvVersion("cv-1")).rejects.toThrow(
      "This CV version is assigned to a job and cannot be deleted.",
    );
    await expect(demoApi.deleteCvVersion("nope")).rejects.toThrow("CV version not found");
    expect(files.has("cv-1")).toBe(true);
    expect(readStored(KEYS.cvVersions)).toEqual([version]);
  });

  it("assigns a version to a process, replaces it and clears it", async () => {
    const demoApi = await loadWith({ jobs: [makeJob()] });
    const first = await demoApi.uploadCvVersion(cv("a.pdf", "one"));
    const second = await demoApi.uploadCvVersion(cv("b.pdf", "two"));

    const assignedFirst = await demoApi.setJobCvVersion("job-1", first.id);
    const assignedSecond = await demoApi.setJobCvVersion("job-1", second.id);
    const cleared = await demoApi.setJobCvVersion("job-1", null);

    expect(assignedFirst).toEqual({ success: true, selected_cv_version: first });
    expect(assignedSecond.selected_cv_version.id).toBe(second.id);
    expect(cleared).toEqual({ success: true, selected_cv_version: null });
    expect(readStored(KEYS.jobs)[0].selected_cv_version).toBeNull();
  });

  it("rejects assigning an unknown version or assigning to an unknown process", async () => {
    const demoApi = await loadWith({ jobs: [makeJob()] });
    const record = await demoApi.uploadCvVersion(cv("a.pdf", "abc"));

    await expect(demoApi.setJobCvVersion("job-1", "nope")).rejects.toThrow("CV version not found");
    await expect(demoApi.setJobCvVersion("missing", record.id)).rejects.toThrow("Selection process not found");
  });
});

describe("demo company logos in the store", () => {
  it("serves bundled logos by company name and saved logos by process", async () => {
    window.localStorage.setItem(KEYS.logos, JSON.stringify({ "job-1": "data:image/png;base64,AAAA" }));
    const demoApi = await loadWith();

    expect(demoApi.getCompanyLogoUrl("Spotify", "spotify.com", "job-2")).toBe("/demo/assets/logos/spotify.svg");
    expect(demoApi.getCompanyLogoUrl("Spotify", "spotify.com", "job-1")).toBe("data:image/png;base64,AAAA");
    expect(demoApi.getCompanyLogoUrl("Nobody", "", "job-2")).toBe("");
  });

  it("explains that backups are unavailable in the browser demo", async () => {
    const demoApi = await loadWith();

    await expect(demoApi.exportBackup()).rejects.toThrow(/unavailable in the browser demo/);
    await expect(/** @type {any} */ (demoApi).importBackup(new Blob(["x"]))).rejects.toThrow(
      /unavailable in the browser demo/,
    );
  });
});
