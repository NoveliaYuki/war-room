import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { api as backend } from "../../public/js/api.js";

/** @typedef {Record<string, (...args: any[]) => Promise<any>>} ApiSurface */

// The exported api is a Proxy over the backend and demo adapters, so the checker sees no members on it.
const api = /** @type {ApiSurface} */ (/** @type {unknown} */ (backend));

describe("api", () => {
  /** @type {import('vitest').Mock} */
  let fetchMock;

  beforeEach(() => {
    fetchMock = vi.fn();
    global.fetch = fetchMock;
  });

  afterEach(() => {
    vi.resetAllMocks();
  });

  const mockResponse = (data, status = 200, ok = true) => {
    fetchMock.mockResolvedValueOnce({
      ok,
      status,
      json: async () => data,
    });
  };

  const methods = [
    "getJobs",
    "getJobCounts",
    "getJob",
    "createJob",
    "updateJob",
    "deleteJob",
    "getTechnologies",
    "createTechnology",
    "updateTechnology",
    "removeTechnologyAssignments",
    "deleteTechnology",
    "reorderJobs",
    "createStage",
    "updateStage",
    "setCurrentStage",
    "getMeetings",
    "scheduleMeeting",
    "deleteStage",
    "reorderStages",
    "createQuestion",
    "reorderQuestions",
    "updateQuestion",
    "deleteQuestion",
    "uploadAttachment",
    "deleteAttachment",
  ];

  methods.forEach((method) => {
    it(`${method} success`, async () => {
      mockResponse({ success: true });
      let res;
      if (["getJobs", "getJobCounts", "getMeetings"].includes(method)) {
        res = await api[method]();
      } else if (
        [
          "getJob",
          "deleteJob",
          "deleteTechnology",
          "removeTechnologyAssignments",
          "deleteStage",
          "deleteQuestion",
          "deleteAttachment",
          "setCurrentStage",
        ].includes(method)
      ) {
        res = await api[method]("id123");
      } else if (
        ["createJob", "createTechnology", "createStage", "createQuestion", "uploadAttachment"].includes(method)
      ) {
        res = await api[method]({});
      } else if (["reorderJobs"].includes(method)) {
        res = await api[method]([]);
      } else if (["reorderStages", "reorderQuestions"].includes(method)) {
        res = await api[method]("id123", []);
      } else {
        res = await api[method]("id123", {});
      }
      expect(res).toEqual({ success: true });
    });

    it(`${method} error response`, async () => {
      fetchMock.mockResolvedValueOnce({
        ok: false,
        status: 400,
        json: async () => ({ error: "Bad Request" }),
      });
      let p;
      if (["getJobs", "getJobCounts", "getMeetings"].includes(method)) {
        p = api[method]();
      } else if (
        [
          "getJob",
          "deleteJob",
          "deleteTechnology",
          "removeTechnologyAssignments",
          "deleteStage",
          "deleteQuestion",
          "deleteAttachment",
          "setCurrentStage",
        ].includes(method)
      ) {
        p = api[method]("id123");
      } else if (
        ["createJob", "createTechnology", "createStage", "createQuestion", "uploadAttachment"].includes(method)
      ) {
        p = api[method]({});
      } else if (["reorderJobs"].includes(method)) {
        p = api[method]([]);
      } else if (["reorderStages", "reorderQuestions"].includes(method)) {
        p = api[method]("id123", []);
      } else {
        p = api[method]("id123", {});
      }
      await expect(p).rejects.toThrow();
    });
  });

  it("encodes only meaningful job filters and optional meeting dates", async () => {
    mockResponse([]);
    await api.getJobs("ongoing", "  data science  ");
    expect(global.fetch).toHaveBeenLastCalledWith("/api/jobs?status=ongoing&search=data+science");
    mockResponse([]);
    await api.getJobs("all", "   ");
    expect(global.fetch).toHaveBeenLastCalledWith("/api/jobs?");
    mockResponse([]);
    await api.getMeetings("2001-01-01 & next");
    expect(global.fetch).toHaveBeenLastCalledWith("/api/meetings?date=2001-01-01%20%26%20next");
  });

  it("encodes identifiers as a single path segment", async () => {
    mockResponse({ id: "a/b ?" });
    await api.getJob("a/b ?");
    expect(global.fetch).toHaveBeenCalledWith("/api/jobs/a%2Fb%20%3F");
  });

  it("uses the search period endpoints and reports failures", async () => {
    mockResponse([{ id: "period-1", name: "March 2026" }]);
    expect(await api.getSearchPeriods()).toEqual([{ id: "period-1", name: "March 2026" }]);
    expect(global.fetch).toHaveBeenLastCalledWith("/api/search-periods");
    mockResponse({ id: "period-1" });
    expect(await api.createSearchPeriod({ name: "March 2026" })).toEqual({ id: "period-1" });
    expect(fetchMock.mock.lastCall[1].body).toBe(JSON.stringify({ name: "March 2026" }));
    mockResponse({ success: true });
    expect(await api.updateSearchPeriod("period/1", { name: "April" })).toEqual({ success: true });
    expect(fetchMock.mock.lastCall[0]).toBe("/api/search-periods/period%2F1");
    mockResponse({ success: true });
    expect(await api.deleteSearchPeriod("period/1")).toEqual({ success: true });

    fetchMock.mockResolvedValueOnce({ ok: false, status: 500, json: () => Promise.reject(new Error("bad json")) });
    await expect(api.createSearchPeriod({})).rejects.toThrow("Failed to create search period");
    fetchMock.mockResolvedValueOnce({ ok: false, status: 409, json: async () => ({}) });
    await expect(api.updateSearchPeriod("id", {})).rejects.toThrow("Failed to update search period");
    fetchMock.mockResolvedValueOnce({ ok: false, status: 404, json: () => Promise.reject(new Error("bad json")) });
    await expect(api.deleteSearchPeriod("id")).rejects.toThrow("Failed to delete search period");
    fetchMock.mockResolvedValueOnce({ ok: false, status: 409, json: async () => ({}) });
    await expect(api.createSearchPeriod({})).rejects.toThrow("Failed to create search period");
    fetchMock.mockResolvedValueOnce({ ok: false, status: 404, json: async () => ({}) });
    await expect(api.deleteSearchPeriod("id")).rejects.toThrow("Failed to delete search period");
  });

  it("returns import previews and exposes failure codes", async () => {
    fetchMock.mockResolvedValueOnce({ ok: true, json: async () => ({ technologies: [] }) });
    await expect(api.previewJobImport({ url: "https://a.example" })).resolves.toEqual({ technologies: [] });
    fetchMock.mockResolvedValueOnce({
      ok: false,
      json: async () => ({ error: "Blocked", code: "blocked", duplicate: { id: "1" } }),
    });
    await expect(api.previewJobImport({})).rejects.toMatchObject({
      message: "Blocked",
      code: "blocked",
      duplicate: { id: "1" },
    });
    fetchMock.mockResolvedValueOnce({ ok: false, json: () => Promise.reject(new Error("invalid json")) });
    await expect(api.previewJobImport({})).rejects.toThrow("Could not import that posting");
  });

  it("reports the create endpoint fallback for unreadable and empty errors", async () => {
    fetchMock.mockResolvedValueOnce({ ok: false, status: 500, json: () => Promise.reject(new Error("invalid json")) });
    await expect(api.createJob({})).rejects.toThrow("Failed to create");
    fetchMock.mockResolvedValueOnce({ ok: false, status: 500, json: async () => ({}) });
    await expect(api.createJob({})).rejects.toThrow("Failed to create job process");
  });

  if (api.getCompanyLogo) {
    it("getCompanyLogo test", async () => {
      mockResponse({ url: "..." });
      const res = await api.getCompanyLogo("example.com");
      expect(res).toBeTruthy();
    });
  }

  it("downloads an encrypted backup and reports an export error", async () => {
    const archive = new Blob(["encrypted"], { type: "application/octet-stream" });
    fetchMock.mockResolvedValueOnce({ ok: true, blob: async () => archive });
    expect(await api.exportBackup()).toBe(archive);
    expect(global.fetch).toHaveBeenLastCalledWith("/api/backup/export");
    fetchMock.mockResolvedValueOnce({ ok: false, json: async () => ({ error: "export failed" }) });
    await expect(api.exportBackup()).rejects.toThrow("export failed");
    fetchMock.mockResolvedValueOnce({
      ok: false,
      json: async () => {
        throw new Error("unreadable");
      },
    });
    await expect(api.exportBackup()).rejects.toThrow("Failed to create backup");
    fetchMock.mockResolvedValueOnce({ ok: false, json: async () => ({}) });
    await expect(api.exportBackup()).rejects.toThrow("Failed to create backup");
  });

  it("sends the selected encrypted backup and surfaces empty-backup confirmation", async () => {
    const archive = new File(["encrypted"], "backup.wrbackup", { type: "application/octet-stream" });
    fetchMock.mockResolvedValueOnce({ ok: true, json: async () => ({ success: true }) });
    expect(await api.importBackup(archive)).toEqual({ success: true });
    const request = fetchMock.mock.lastCall[1];
    expect(request.method).toBe("POST");
    expect(request.body.get("backup")).toBe(archive);
    expect(request.body.get("allow_empty")).toBe("false");
    fetchMock.mockResolvedValueOnce({
      ok: false,
      json: async () => ({ error: "empty backup", requires_confirmation: true }),
    });
    await expect(api.importBackup(archive, true)).rejects.toMatchObject({
      message: "empty backup",
      requiresEmptyConfirmation: true,
    });
    expect(fetchMock.mock.lastCall[1].body.get("allow_empty")).toBe("true");
    fetchMock.mockResolvedValueOnce({
      ok: false,
      json: async () => {
        throw new Error("unreadable");
      },
    });
    await expect(api.importBackup(archive)).rejects.toMatchObject({
      message: "Failed to import backup",
      requiresEmptyConfirmation: false,
    });
    fetchMock.mockResolvedValueOnce({ ok: false, json: async () => ({}) });
    await expect(api.importBackup(archive)).rejects.toMatchObject({
      message: "Failed to import backup",
      requiresEmptyConfirmation: false,
    });
  });

  it("uses the CV library API contract and encodes version and job identifiers", async () => {
    mockResponse([{ id: "v1", version_number: 1 }]);
    expect(await api.getCvVersions()).toEqual([{ id: "v1", version_number: 1 }]);
    expect(global.fetch).toHaveBeenLastCalledWith("/api/cv/versions");

    const file = new File(["cv"], "cv.pdf", { type: "application/pdf" });
    mockResponse({ id: "v2" });
    expect(await api.uploadCvVersion(file)).toEqual({ id: "v2" });
    expect(fetchMock.mock.lastCall[0]).toBe("/api/cv/versions");
    expect(fetchMock.mock.lastCall[1].body.get("file")).toBe(file);

    const cvBlob = new Blob(["cv"]);
    fetchMock.mockResolvedValueOnce({ ok: true, blob: async () => cvBlob });
    expect(await api.downloadCvVersion("v/2")).toBe(cvBlob);
    expect(global.fetch).toHaveBeenLastCalledWith("/api/cv/versions/v%2F2/download");

    mockResponse({ success: true });
    await api.deleteCvVersion("v/2");
    expect(fetchMock.mock.lastCall).toEqual(["/api/cv/versions/v%2F2", { method: "DELETE" }]);

    fetchMock.mockResolvedValueOnce({ ok: true, status: 204, json: () => Promise.reject(new Error("empty body")) });
    await expect(api.deleteCvVersion("v/3")).resolves.toEqual({ success: true });

    mockResponse({ success: true });
    await api.setJobCvVersion("job/1", null);
    expect(fetchMock.mock.lastCall[0]).toBe("/api/jobs/job%2F1/cv-version");
    expect(JSON.parse(fetchMock.mock.lastCall[1].body)).toEqual({ version_id: null });
  });

  it("shows the server message for job, CV, and question changes in the selected language", async () => {
    fetchMock.mockResolvedValueOnce({
      ok: false,
      status: 400,
      json: async () => ({ error: "position_title is required" }),
    });
    await expect(api.updateJob("job-1", { position_title: "" })).rejects.toThrow("Enter a position title.");
    fetchMock.mockResolvedValueOnce({ ok: false, status: 404, json: async () => ({ error: "Question not found" }) });
    await expect(api.updateQuestion("q-1", {})).rejects.toThrow("This question no longer exists.");
    fetchMock.mockResolvedValueOnce({
      ok: false,
      status: 400,
      json: async () => ({ error: "question text is required" }),
    });
    await expect(api.createQuestion({ stage_id: "s", question: "" })).rejects.toThrow("Enter the question text.");
    fetchMock.mockResolvedValueOnce({ ok: false, status: 502, json: async () => null });
    await expect(api.updateJob("job-1", {})).rejects.toThrow("HTTP error: 502");
  });

  it("reports CV endpoint failures and fallback messages", async () => {
    fetchMock.mockResolvedValueOnce({ ok: false, status: 502 });
    await expect(api.getCvVersions()).rejects.toThrow("HTTP error: 502");
    fetchMock.mockResolvedValueOnce({ ok: false, status: 413, json: async () => ({ error: "CV is too large" }) });
    await expect(api.uploadCvVersion(new File(["pdf"], "cv.pdf"))).rejects.toThrow("CV is too large");
    fetchMock.mockResolvedValueOnce({ ok: false, status: 500, json: () => Promise.reject(new Error("invalid JSON")) });
    await expect(api.uploadCvVersion(new File(["pdf"], "cv.pdf"))).rejects.toThrow("Failed to upload CV");
    fetchMock.mockResolvedValueOnce({ ok: false, status: 404 });
    await expect(api.downloadCvVersion("missing")).rejects.toThrow("HTTP error: 404");
    fetchMock.mockResolvedValueOnce({ ok: false, status: 409, json: async () => ({}) });
    await expect(api.deleteCvVersion("assigned")).rejects.toThrow("HTTP error: 409");
    fetchMock.mockResolvedValueOnce({ ok: false, status: 500, json: () => Promise.reject(new Error("invalid JSON")) });
    await expect(api.deleteCvVersion("broken")).rejects.toThrow("HTTP error: 500");
    fetchMock.mockResolvedValueOnce({ ok: false, status: 422 });
    await expect(api.setJobCvVersion("job-1", "missing")).rejects.toThrow("HTTP error: 422");
  });

  it("uses fallback errors for empty technology and search-period API errors", async () => {
    fetchMock.mockResolvedValueOnce({ ok: false, status: 503 });
    await expect(api.getSearchPeriods()).rejects.toThrow("HTTP error: 503");

    /** @type {[() => Promise<any>, string][]} */
    const failures = [
      [() => api.createTechnology({ name: "Example" }), "Failed to create technology"],
      [() => api.updateTechnology("tech-1", { name: "Example" }), "Failed to update technology"],
      [() => api.deleteTechnology("tech-1"), "Failed to delete technology"],
      [() => api.uploadCvVersion(new File(["pdf"], "cv.pdf")), "Failed to upload CV"],
    ];
    for (const [invoke, message] of failures) {
      fetchMock.mockResolvedValueOnce({ ok: false, status: 500, json: async () => ({}) });
      await expect(invoke()).rejects.toThrow(message);
    }
  });

  it("uses a shared logo URL contract for the avatar component", () => {
    expect(api.getCompanyLogoUrl("Acme & Sons", "acme.test", "job/1")).toBe(
      "/api/company-logo?company=Acme%20%26%20Sons&domain=acme.test&job_id=job%2F1",
    );
  });

  it("covers the Google Drive backup API", async () => {
    mockResponse({ configured: true, connected: true, email: "a@example.com" });
    await expect(api.getGoogleStatus()).resolves.toEqual({ configured: true, connected: true, email: "a@example.com" });
    expect(global.fetch).toHaveBeenLastCalledWith("/api/google/status");

    mockResponse({ access_token: "short-lived-token" });
    await expect(api.getGooglePickerToken()).resolves.toEqual({ access_token: "short-lived-token" });
    expect(global.fetch).toHaveBeenLastCalledWith("/api/google/picker-token", { cache: "no-store" });
    fetchMock.mockResolvedValueOnce({ ok: false, status: 502, json: async () => ({ error: "Drive unavailable" }) });
    await expect(api.getGooglePickerToken()).rejects.toThrow("Drive unavailable");
    fetchMock.mockResolvedValueOnce({ ok: false, status: 502, json: async () => ({}) });
    await expect(api.getGooglePickerToken()).rejects.toThrow("Failed to open Drive folder picker");
    fetchMock.mockResolvedValueOnce({ ok: false, status: 502, json: () => Promise.reject(new Error("bad json")) });
    await expect(api.getGooglePickerToken()).rejects.toThrow("Failed to open Drive folder picker");
    fetchMock.mockResolvedValueOnce({ ok: false, status: 502, json: () => Promise.reject(new Error("bad json")) });
    await expect(api.getGoogleFolders("")).rejects.toThrow("Failed to list Drive folders");

    mockResponse([{ id: "folder-1", name: "Backups" }]);
    await expect(api.getGoogleFolders("Back")).resolves.toEqual([{ id: "folder-1", name: "Backups" }]);
    expect(global.fetch).toHaveBeenLastCalledWith("/api/google/folders?q=Back");
    fetchMock.mockResolvedValueOnce({ ok: false, status: 500, json: async () => ({}) });
    await expect(api.getGoogleFolders()).rejects.toThrow("Failed to list Drive folders");

    mockResponse({ connected: true, folder_id: "folder-1" });
    await expect(api.setGoogleFolder("folder-1", "Backups")).resolves.toEqual({
      connected: true,
      folder_id: "folder-1",
    });
    expect(fetchMock.mock.lastCall[0]).toBe("/api/google/folder");
    expect(fetchMock.mock.lastCall[1].body).toBe(JSON.stringify({ folder_id: "folder-1", folder_name: "Backups" }));

    mockResponse({ success: true });
    await expect(api.revokeGoogleDrive()).resolves.toEqual({ success: true });
    expect(global.fetch).toHaveBeenLastCalledWith("/api/google/revoke", { method: "POST" });

    mockResponse({ connected: true, last_status: "ok" });
    await expect(api.backupNowGoogle()).resolves.toEqual({ connected: true, last_status: "ok" });

    fetchMock.mockResolvedValueOnce({
      ok: false,
      status: 409,
      json: async () => ({ error: "no google account connected" }),
    });
    await expect(api.getGoogleFolders()).rejects.toThrow("no google account connected");
    fetchMock.mockResolvedValueOnce({ ok: false, status: 500, json: async () => ({}) });
    await expect(api.setGoogleFolder("", "")).rejects.toThrow("Failed to save the Drive folder selection");
    fetchMock.mockResolvedValueOnce({ ok: false, status: 502, json: async () => ({}) });
    await expect(api.backupNowGoogle()).rejects.toThrow("Drive backup failed");
    fetchMock.mockResolvedValueOnce({ ok: false, status: 503, json: async () => ({}) });
    await expect(api.getGoogleStatus()).rejects.toThrow("HTTP error: 503");
    fetchMock.mockResolvedValueOnce({ ok: false, status: 503, json: async () => ({}) });
    await expect(api.revokeGoogleDrive()).rejects.toThrow("HTTP error: 503");
  });

  it("reads and saves the automatic backup schedule", async () => {
    mockResponse({ frequency: "off" });
    await expect(api.getBackupSchedule()).resolves.toEqual({ frequency: "off" });
    expect(global.fetch).toHaveBeenLastCalledWith("/api/google/backup-schedule", { cache: "no-store" });
    const schedule = { frequency: "weekly", weekday: 1, time: "09:00", time_zone: "Europe/Madrid" };
    mockResponse(schedule);
    await expect(api.saveBackupSchedule(schedule)).resolves.toEqual(schedule);
    expect(fetchMock.mock.lastCall[1]).toMatchObject({ method: "PUT", body: JSON.stringify(schedule) });

    fetchMock.mockResolvedValueOnce({ ok: false, status: 503, json: async () => ({}) });
    await expect(api.getBackupSchedule()).rejects.toThrow("HTTP error: 503");
    fetchMock.mockResolvedValueOnce({
      ok: false,
      status: 400,
      json: async () => ({ error: "Choose a day of the week" }),
    });
    await expect(api.saveBackupSchedule(schedule)).rejects.toThrow("Choose a day of the week.");
    fetchMock.mockResolvedValueOnce({
      ok: false,
      status: 500,
      json: async () => {
        throw new Error("not json");
      },
    });
    await expect(api.saveBackupSchedule(schedule)).rejects.toThrow("Could not save the backup schedule");
  });

  it("covers the auth session API", async () => {
    mockResponse({ id: "u1", email: "a@example.com", name: "A", picture_url: "https://example.com/a.png" });
    await expect(api.getAuthMe()).resolves.toEqual({
      id: "u1",
      email: "a@example.com",
      name: "A",
      picture_url: "https://example.com/a.png",
    });
    expect(global.fetch).toHaveBeenLastCalledWith("/api/auth/me", { credentials: "same-origin", cache: "no-store" });

    fetchMock.mockResolvedValueOnce({ ok: false, status: 401 });
    await expect(api.getAuthMe()).resolves.toBeNull();

    mockResponse({ success: true });
    await expect(api.signOut()).resolves.toEqual({ success: true });
    expect(global.fetch).toHaveBeenLastCalledWith("/api/auth/signout", { method: "POST" });

    fetchMock.mockResolvedValueOnce({ ok: false, status: 500 });
    await expect(api.signOut()).rejects.toThrow("HTTP error: 500");

    const avatar = new File(["png"], "me.png", { type: "image/png" });
    mockResponse({ id: "u1", email: "a@example.com", avatar_url: "/api/account/avatar?v=1" });
    expect(await api.uploadAvatar(avatar)).toEqual({
      id: "u1",
      email: "a@example.com",
      avatar_url: "/api/account/avatar?v=1",
    });
    expect(fetchMock.mock.lastCall[0]).toBe("/api/account/avatar");
    expect(fetchMock.mock.lastCall[1].method).toBe("POST");
    expect(fetchMock.mock.lastCall[1].body.get("file")).toBe(avatar);

    fetchMock.mockResolvedValueOnce({
      ok: false,
      status: 400,
      json: async () => ({ error: "Choose a PNG or JPEG image" }),
    });
    await expect(api.uploadAvatar(avatar)).rejects.toThrow("Choose a PNG or JPEG image");
    fetchMock.mockResolvedValueOnce({ ok: false, status: 500, json: () => Promise.reject(new Error("invalid JSON")) });
    await expect(api.uploadAvatar(avatar)).rejects.toThrow("Failed to update profile picture");

    mockResponse({ id: "u1", email: "a@example.com" });
    expect(await api.removeAvatar()).toEqual({ id: "u1", email: "a@example.com" });
    expect(global.fetch).toHaveBeenLastCalledWith("/api/account/avatar", { method: "DELETE" });

    fetchMock.mockResolvedValueOnce({ ok: false, status: 500 });
    await expect(api.removeAvatar()).rejects.toThrow("HTTP error: 500");
  });

  it("gives attachment rows a download URL from the selected data source", async () => {
    mockResponse({ id: "job", attachments: [{ id: "file/1" }] });
    const job = await api.getJob("job");
    expect(job.attachments[0].download_url).toBe("/api/attachments/file%2F1/download");
  });

  it("reports a failed connection in the interface language and passes cancellations through", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await expect(api.getJobs()).rejects.toThrow("Could not reach War Room. Check your connection and try again.");
    const abort = Object.assign(new Error("aborted"), { name: "AbortError" });
    fetchMock.mockRejectedValueOnce(abort);
    await expect(api.getJobs()).rejects.toBe(abort);
  });

  it("shows server messages through their translations", async () => {
    mockResponse({ error: "sign in required" }, 401, false);
    await expect(api.createTechnology({})).rejects.toThrow("Sign in to continue.");
  });
});
