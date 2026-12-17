/**
 * @fileoverview Unit tests for the question list, stage tracker, schedule view, and process card components.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  api: {
    getCompanyLogoUrl: vi.fn((company) => `/api/company-logo?company=${encodeURIComponent(company)}`),
    createQuestion: vi.fn(),
    updateQuestion: vi.fn(),
    deleteQuestion: vi.fn(),
    reorderQuestions: vi.fn(),
    createStage: vi.fn(),
    updateStage: vi.fn(),
    deleteStage: vi.fn(),
    reorderStages: vi.fn(),
    getMeetings: vi.fn(),
    getJob: vi.fn(),
    updateJob: vi.fn(),
    deleteJob: vi.fn(),
    reorderJobs: vi.fn(),
  },
  openDetailModal: vi.fn(),
  confirmAction: vi.fn(),
}));

vi.mock("../../public/js/api.js", () => ({ api: mocks.api }));
vi.mock("../../public/js/components/detailModal.js", () => ({ openDetailModal: mocks.openDetailModal }));
vi.mock("../../public/js/utils/confirmDialog.js", () => ({ confirmAction: mocks.confirmAction }));

import { renderQuestionList, enableQuestionReordering } from "../../public/js/components/questionList.js";
import { renderStageTracker } from "../../public/js/components/stageTracker.js";
import { renderScheduleView } from "../../public/js/components/scheduleView.js";
import { renderCardGrid } from "../../public/js/components/cardGrid.js";
import { renderCompanyAvatar } from "../../public/js/avatar.js";

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  document.body.innerHTML = "";
  vi.clearAllMocks();
  vi.stubGlobal(
    "confirm",
    vi.fn(() => true),
  );
  mocks.confirmAction.mockImplementation(async ({ title, message }) => window.confirm(`${title} ${message}`));
  mocks.api.createQuestion.mockResolvedValue({});
  mocks.api.updateQuestion.mockResolvedValue({});
  mocks.api.deleteQuestion.mockResolvedValue({});
  mocks.api.reorderQuestions.mockResolvedValue({});
  mocks.api.createStage.mockResolvedValue({});
  mocks.api.updateStage.mockResolvedValue({});
  mocks.api.deleteStage.mockResolvedValue({});
  mocks.api.reorderStages.mockResolvedValue({});
  mocks.api.getMeetings.mockResolvedValue([]);
  mocks.api.getJob.mockResolvedValue({});
  mocks.api.updateJob.mockResolvedValue({});
  mocks.api.deleteJob.mockResolvedValue({});
  mocks.api.reorderJobs.mockResolvedValue({});
});

describe("question list", () => {
  it("renders questions as text and saves answer notes", async () => {
    const changed = vi.fn();
    const root = renderQuestionList(
      "s1",
      [
        { id: "q1", question: "Question one", is_asked: 1, answer_notes: "notes" },
        { id: "q2", question: "Question two", is_asked: 0 },
      ],
      changed,
    );
    expect(root.querySelector(".questions-header").textContent).not.toContain("asked");
    expect(root.querySelectorAll(".question-item")).toHaveLength(2);
    expect(root.querySelector(".question-checkbox")).toBeNull();
    expect(root.querySelector(".question-text").textContent).toBe("Question one");
    root.querySelector(".question-answer-box").dispatchEvent(new Event("change"));
    /** @type {HTMLElement} */ (root.querySelector(".question-delete-btn")).click();
    await flush();
    expect(mocks.api.updateQuestion).toHaveBeenCalledWith("q1", { answer_notes: "notes" });
    expect(mocks.api.deleteQuestion).toHaveBeenCalledWith("q1");
    expect(changed).toHaveBeenCalled();
  });

  it("creates non-empty questions and ignores whitespace", async () => {
    const root = renderQuestionList("stage-x", [], vi.fn());
    const input = /** @type {HTMLInputElement} */ (root.querySelector(".add-question-input"));
    const form = /** @type {HTMLFormElement} */ (root.querySelector("form"));
    input.value = "  ";
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    expect(mocks.api.createQuestion).not.toHaveBeenCalled();
    input.value = "  New question  ";
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await flush();
    expect(mocks.api.createQuestion).toHaveBeenCalledWith({
      stage_id: "stage-x",
      question: "New question",
      answer_notes: "",
    });
    expect(input.value).toBe("");
  });

  it("reorders pointer dragged questions and ignores non-primary pointer presses", async () => {
    const root = renderQuestionList(
      "stage-x",
      [
        { id: "a", question: "A" },
        { id: "b", question: "B" },
      ],
      undefined,
    );
    const [first, second] = root.querySelectorAll(".question-item");
    first.getBoundingClientRect = () => /** @type {any} */ ({ top: 0, bottom: 20, left: 0, width: 100, height: 20 }); // partial DOMRect fake
    second.getBoundingClientRect = () => /** @type {any} */ ({ top: 30, bottom: 50, left: 0, width: 100, height: 20 });
    const handle = first.querySelector(".question-drag-handle");
    handle.dispatchEvent(new PointerEvent("pointerdown", { button: 2, clientY: 5 }));
    expect(root.querySelector(".question-drop-placeholder")).toBeNull();
    handle.dispatchEvent(new PointerEvent("pointerdown", { button: 0, clientY: 5, bubbles: true }));
    window.dispatchEvent(new PointerEvent("pointermove", { clientY: 45 }));
    window.dispatchEvent(new PointerEvent("pointerup"));
    await flush();
    expect(mocks.api.reorderQuestions).toHaveBeenCalledWith("stage-x", ["b", "a"]);
  });

  it("safely handles a missing reorder list", () => {
    expect(enableQuestionReordering(null, "s1", vi.fn())).toBeUndefined();
  });
});

describe("stage tracker", () => {
  it("renders an empty state and adds a stage form", async () => {
    const refreshed = vi.fn();
    const root = renderStageTracker("job-1", [], refreshed);
    expect(root.querySelector(".empty-state")).not.toBeNull();
    /** @type {HTMLElement} */ (root.querySelector(".btn-new-stage")).click();
    /** @type {HTMLInputElement} */ (root.querySelector(".stage-title-input")).value = "Design";
    /** @type {HTMLInputElement} */ (root.querySelector(".stage-desc-input")).value = "Architecture discussion";
    root.querySelector("form").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await flush();
    expect(mocks.api.createStage).toHaveBeenCalledWith({
      job_id: "job-1",
      stage_type: "Technical",
      custom_title: "Design",
      description: "Architecture discussion",
      status: "pending",
    });
    expect(refreshed).toHaveBeenCalled();
  });

  it("updates status, reorders and confirms stage deletion", async () => {
    const refreshed = vi.fn();
    const root = renderStageTracker(
      "j",
      [
        { id: "a", stage_type: "HR", custom_title: "First", status: "current", description: "Intro" },
        { id: "b", stage_type: "Offer & Decision", status: "pending" },
      ],
      refreshed,
    );
    const cards = root.querySelectorAll(".stage-card");
    /** @type {HTMLSelectElement} */ (cards[0].querySelector("select")).value = "completed";
    cards[0].querySelector("select").dispatchEvent(new Event("change"));
    /** @type {HTMLElement} */ (cards[0].querySelector('[title="Move Stage Down"]')).click();
    /** @type {HTMLElement} */ (cards[1].querySelector('[title="Move Stage Up"]')).click();
    /** @type {HTMLElement} */ (cards[0].querySelector('[title="Remove Stage"]')).click();
    await flush();
    expect(mocks.api.updateStage).toHaveBeenCalledWith("a", { status: "completed" });
    expect(mocks.api.reorderStages).toHaveBeenCalledWith("j", ["b", "a"]);
    expect(mocks.api.deleteStage).toHaveBeenCalledWith("a");
    expect(refreshed).toHaveBeenCalled();
  });

  it("handles stage defaults, boundaries, canceled actions, and API failures", async () => {
    const refreshed = vi.fn();
    const root = renderStageTracker(
      "job",
      [
        { id: "first", stage_type: "Unknown", status: "invalid", description: "" },
        { id: "last", stage_type: "HR", status: "pending", description: "Screening" },
      ],
      refreshed,
    );
    const cards = root.querySelectorAll(".stage-card");
    expect(cards[0].classList.contains("is-pending")).toBe(true);
    expect(/** @type {HTMLElement} */ (cards[0].querySelector(".stage-type-badge")).classList.contains("HR")).toBe(
      true,
    );
    expect(cards[0].querySelector(".stage-description")).toBeNull();
    expect(cards[0].querySelector('[title="Move Stage Up"]')).toBeNull();
    expect(cards[0].querySelector('[title="Move Stage Down"]')).not.toBeNull();
    expect(cards[1].querySelector('[title="Move Stage Up"]')).not.toBeNull();
    expect(cards[1].querySelector('[title="Move Stage Down"]')).toBeNull();

    mocks.api.updateStage.mockRejectedValueOnce(new Error("status failed"));
    /** @type {HTMLSelectElement} */ (cards[0].querySelector("select")).value = "skipped";
    cards[0].querySelector("select").dispatchEvent(new Event("change"));
    mocks.api.reorderStages.mockRejectedValueOnce(new Error("reorder failed"));
    /** @type {HTMLElement} */ (cards[0].querySelector('[title="Move Stage Down"]')).click();
    vi.stubGlobal(
      "confirm",
      vi.fn(() => false),
    );
    /** @type {HTMLElement} */ (cards[0].querySelector('[title="Remove Stage"]')).click();
    await flush();
    expect(mocks.api.deleteStage).not.toHaveBeenCalled();

    vi.stubGlobal(
      "confirm",
      vi.fn(() => true),
    );
    mocks.api.deleteStage.mockRejectedValueOnce(new Error("delete failed"));
    /** @type {HTMLElement} */ (cards[0].querySelector('[title="Remove Stage"]')).click();
    await flush();

    /** @type {HTMLElement} */ (root.querySelector(".btn-new-stage")).click();
    const form = root.querySelector(".inline-stage-form");
    /** @type {HTMLInputElement} */ (form.querySelector(".stage-title-input")).value = "   ";
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    expect(mocks.api.createStage).not.toHaveBeenCalled();
    /** @type {HTMLInputElement} */ (form.querySelector(".stage-title-input")).value = "Follow-up";
    /** @type {HTMLInputElement} */ (form.querySelector(".stage-desc-input")).value = "   ";
    mocks.api.createStage.mockRejectedValueOnce(new Error("create failed"));
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await flush();
    expect(mocks.api.createStage).toHaveBeenCalledWith({
      job_id: "job",
      stage_type: "Technical",
      custom_title: "Follow-up",
      description: "",
      status: "pending",
    });
  });

  it("supports stage actions when the optional refresh callback is absent", async () => {
    const root = renderStageTracker(
      "job",
      [
        { id: "one", stage_type: "HR", status: "pending" },
        { id: "two", stage_type: "Technical", status: "current" },
      ],
      undefined,
    );
    const cards = root.querySelectorAll(".stage-card");
    /** @type {HTMLSelectElement} */ (cards[0].querySelector("select")).value = "completed";
    cards[0].querySelector("select").dispatchEvent(new Event("change"));
    /** @type {HTMLElement} */ (cards[0].querySelector('[title="Move Stage Down"]')).click();
    vi.stubGlobal(
      "confirm",
      vi.fn(() => true),
    );
    /** @type {HTMLElement} */ (cards[0].querySelector('[title="Remove Stage"]')).click();
    /** @type {HTMLElement} */ (root.querySelector(".btn-new-stage")).click();
    const form = root.querySelector(".inline-stage-form");
    /** @type {HTMLInputElement} */ (form.querySelector(".stage-title-input")).value = "Screen";
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await flush();
    expect(mocks.api.updateStage).toHaveBeenCalledWith("one", { status: "completed" });
    expect(mocks.api.reorderStages).toHaveBeenCalledWith("job", ["two", "one"]);
    expect(mocks.api.deleteStage).toHaveBeenCalledWith("one");
    expect(mocks.api.createStage).toHaveBeenCalledWith({
      job_id: "job",
      stage_type: "Technical",
      custom_title: "Screen",
      description: "",
      status: "pending",
    });
    const emptyRoot = renderStageTracker("job", [], undefined);
    /** @type {HTMLElement} */ (emptyRoot.querySelector(".btn-new-stage")).click();
    /** @type {HTMLElement} */ (emptyRoot.querySelector(".btn-cancel-stage")).click();
  });

  it("canceling the stage form invokes refresh", () => {
    const refreshed = vi.fn();
    const root = renderStageTracker("j", [], refreshed);
    /** @type {HTMLElement} */ (root.querySelector(".btn-new-stage")).click();
    /** @type {HTMLElement} */ (root.querySelector(".btn-cancel-stage")).click();
    expect(refreshed).toHaveBeenCalledOnce();
  });
});

describe("schedule view", () => {
  it("keeps the current view visible while a tab switch waits for meetings", async () => {
    const root = document.createElement("div");
    root.innerHTML = "<p>Current view</p>";
    const currentView = root.firstElementChild;
    let finishMeetings;
    mocks.api.getMeetings.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishMeetings = resolve;
        }),
    );
    const loading = renderScheduleView(root, document.createElement("div"), document.createElement("div"), vi.fn(), {
      showLoading: false,
    });
    expect(root.firstElementChild).toBe(currentView);
    expect(root.querySelector(".schedule-loading-state")).toBeNull();
    finishMeetings([]);
    await loading;
    expect(root.querySelector(".schedule-container")).not.toBeNull();
    expect(root.querySelector(".loading-crossfade-overlay")).toBeNull();
  });

  it("reuses meetings already fetched by the app without a second request", async () => {
    const callsBefore = mocks.api.getMeetings.mock.calls.length;
    const root = document.createElement("div");
    await renderScheduleView(root, document.createElement("div"), document.createElement("div"), vi.fn(), {
      showLoading: false,
      meetings: [],
    });
    expect(mocks.api.getMeetings.mock.calls.length).toBe(callsBefore);
    expect(root.querySelector(".schedule-container")).not.toBeNull();
  });

  it("renders a valid scheduled date with its weekday without timezone shifts", async () => {
    const root = document.createElement("div");
    mocks.api.getMeetings.mockResolvedValueOnce([
      {
        job_id: "j1",
        meeting_date: "2026-10-13",
        meeting_time: "12:30",
        meeting_type: "video",
        stage_type: "Technical",
        position_title: "Engineer",
        company_name: "Acme",
      },
    ]);
    await renderScheduleView(root, document.createElement("div"), document.createElement("div"), vi.fn());
    expect(root.textContent).toMatch(/Tue, Oct 13, 2026/);
  });

  let meeting, root, modal, backdrop, row;

  async function renderEmptyAndCurrentSchedule() {
    const date = (offset) => {
      const d = new Date();
      d.setDate(d.getDate() + offset);
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    };
    meeting = (id, offset, extra = {}) => ({
      job_id: id,
      meeting_date: offset === null ? "" : date(offset),
      meeting_time: "10:00",
      meeting_type: "video",
      stage_type: "Technical",
      position_title: "Engineer",
      company_name: "Acme",
      ...extra,
    });
    root = document.createElement("div");
    mocks.api.getMeetings.mockResolvedValueOnce([]);
    await renderScheduleView(root, document.createElement("div"), document.createElement("div"), vi.fn());
    expect(root.querySelector(".empty-state")).not.toBeNull();
  }

  function renderNextMeeting() {
    mocks.api.getMeetings.mockResolvedValueOnce([
      meeting("today", 0, {
        recruiter_name: "R",
        recruiter_contact: "123|abc",
        stage_notes: "Bring notes",
        meeting_url: "https://meet.example",
      }),
      meeting("unknown-today", 0, {
        company_name: "Unknown",
        recruiter_name: "No Contact Details",
        recruiter_contact: "",
      }),
      meeting("phone", 0, {
        meeting_type: "phone",
        meeting_url: "javascript:alert(1)",
        recruiter_contact: "<img src=x onerror=alert(1)>|x",
      }),
      meeting("phone-no-contact", 0, { meeting_type: "phone", meeting_time: "", recruiter_contact: "" }),
      meeting("untrusted-type", 0, {
        meeting_type: 'video\" onmouseover=alert(1)',
        stage_type: "<img src=x onerror=alert(1)>",
      }),
      meeting("tomorrow", 1, {
        meeting_type: 'video" onmouseover=alert(1)',
        meeting_url: "https://future.example",
        recruiter_name: "Future recruiter",
        stage_notes: "Confirm panel with the interview team and review the role expectations before the conversation.",
        stage_interviewers: [{ name: "Taylor" }],
        company_domain: "acme.example",
        avatar_seed: "Acme",
      }),
      meeting("onsite-maps", 0, { meeting_type: "onsite", meeting_url: "https://maps.example/today" }),
      meeting("onsite-maps-later", 3, { meeting_type: "onsite", meeting_url: "https://maps.example/later" }),
      meeting("onsite-tbd", 2, {
        company_name: "Unknown",
        meeting_type: "onsite",
        meeting_time: "",
        recruiter_name: "Recruiter without contact",
        recruiter_contact: "",
      }),
      meeting("future", 4, { company_name: "Unknown" }),
      meeting("future-phone", 5, {
        meeting_type: "phone",
        meeting_url: "javascript:alert(1)",
        recruiter_contact: "555-0100|mobile",
      }),
      meeting("undated", null),
      meeting("past", -1),
    ]);
  }

  async function renderFutureMeetings() {
    modal = document.createElement("div");
    backdrop = document.createElement("div");
    await renderScheduleView(root, modal, backdrop, vi.fn());
    expect(root.querySelector(".today-banner.has-meetings")).not.toBeNull();
    expect(root.textContent).toContain("Tomorrow");
    expect(root.textContent).toContain("Upcoming Dates");
    expect(root.textContent).toContain("Past Meetings");
    expect(root.querySelector('a[href="https://meet.example"]')).not.toBeNull();
    expect(root.querySelector('a[href="https://future.example"]')).not.toBeNull();
    expect(root.querySelector('a[href^="javascript:"]')).toBeNull();
    expect(root.querySelector('a[href="https://maps.example/today"]').textContent).toContain("Open in Maps");
    expect(root.querySelector('a[href="https://maps.example/later"]').textContent).toContain("Open in Maps");
    expect(root.querySelector('a[href="https://meet.example"]').textContent).toContain("Join Meeting");
    expect(root.querySelector(".meeting-row-right .phone-call-indicator").textContent).toContain("Phone");
    expect(root.querySelector('.today-meeting-card[data-jobid="phone"] .phone-call-indicator').textContent).toContain(
      "<img src=x onerror=alert(1)>",
    );
    expect(
      root.querySelector('.today-meeting-card[data-jobid="phone-no-contact"] .phone-call-indicator').textContent,
    ).toContain("Phone Call");
    expect(
      root.querySelector('.today-meeting-card[data-jobid="phone-no-contact"] .meeting-time-badge').textContent,
    ).toContain("Time TBD");
    expect(root.querySelector(".meeting-format-pill[onmouseover]")).toBeNull();
    expect(root.querySelector(".meeting-row-card .meeting-format-pill[onmouseover]")).toBeNull();
    expect(
      /** @type {HTMLElement} */ (root.querySelector(".meeting-row-card .meeting-format-pill")).classList.contains(
        "pill-video",
      ),
    ).toBe(true);
    expect(root.querySelector(".meeting-row-card").textContent).toContain("Interviewers: Taylor");
    expect(root.querySelector(".meeting-row-card .meeting-format-pill.pill-onsite").textContent).toContain("On-Site");
  }

  function renderPastMeetings() {
    const onsiteMeetingRow = [...root.querySelectorAll(".meeting-row-card")].find(
      (row) => row.querySelector(".pill-onsite") && !row.querySelector('a[href^="https://maps.example"]'),
    );
    expect(onsiteMeetingRow.querySelector(".meeting-time-badge").textContent).toContain("Time TBD");
    expect(onsiteMeetingRow.textContent).toContain("Unknown Company (Undisclosed)");
    const noteRoot = root.querySelector(".meeting-row-card");
    const noteContent = noteRoot.querySelector(".meeting-note-content");
    const noteToggle = /** @type {HTMLButtonElement} */ (noteRoot.querySelector(".meeting-note-toggle"));
    Object.defineProperties(noteContent, {
      scrollHeight: { configurable: true, value: 160 },
      clientHeight: { configurable: true, value: 60 },
    });
    document.body.append(root);
    window.dispatchEvent(new Event("resize"));
    expect(noteToggle.hidden).toBe(false);
    noteToggle.click();
    expect(/** @type {HTMLElement} */ (noteRoot.querySelector(".meeting-note")).classList.contains("is-expanded")).toBe(
      true,
    );
    expect(noteToggle.getAttribute("aria-expanded")).toBe("true");
    noteToggle.click();
    expect(/** @type {HTMLElement} */ (noteRoot.querySelector(".meeting-note")).classList.contains("is-expanded")).toBe(
      false,
    );
    expect(noteToggle.getAttribute("aria-expanded")).toBe("false");
    const scheduleLogo = root.querySelector(".meeting-row-card .company-logo-img");
    const jobCardLogo = document.createElement("div");
    jobCardLogo.innerHTML = renderCompanyAvatar("Acme", "Acme", 64, "acme.example", "tomorrow");
    expect(scheduleLogo.getAttribute("src")).toBe(jobCardLogo.querySelector(".company-logo-img").getAttribute("src"));
    expect(root.querySelector(".stage-type-badge img")).toBeNull();
    expect(root.querySelector(".today-meeting-card img")).toBeNull();
  }

  async function renderPhoneAndUnsafeUrlMeetings() {
    /** @type {HTMLElement} */ (root.querySelector(".btn-open-meeting")).click();
    await flush();
    expect(backdrop.classList.contains("active")).toBe(false);
    expect(mocks.openDetailModal).toHaveBeenCalled();

    row = /** @type {HTMLElement} */ (root.querySelector(".meeting-row-card"));
    expect(row.textContent).not.toContain("Open Process");
    row.dataset.stageid = "stage-2";
    mocks.openDetailModal.mockClear();
    /** @type {HTMLElement} */ (row.querySelector(".meeting-row-meta")).click();
    await flush();
    expect(mocks.openDetailModal).toHaveBeenLastCalledWith(modal, backdrop, "tomorrow", expect.any(Function), {
      stageId: "stage-2",
    });

    mocks.openDetailModal.mockClear();
    /** @type {HTMLElement} */ (row.querySelector(".meeting-open-trigger")).click();
    await flush();
    expect(mocks.openDetailModal).toHaveBeenCalledTimes(1);

    mocks.openDetailModal.mockClear();
    row.querySelector("a.btn-join-call").addEventListener("click", (event) => event.preventDefault());
    /** @type {HTMLElement} */ (row.querySelector("a.btn-join-call")).click();
    /** @type {HTMLElement} */ (row.querySelector(".meeting-note-toggle")).click();
    await flush();
    expect(mocks.openDetailModal).not.toHaveBeenCalled();

    const selection = vi
      .spyOn(window, "getSelection")
      .mockReturnValue(/** @type {any} */ ({ toString: () => "copied note" })); // partial Selection fake
    /** @type {HTMLElement} */ (row.querySelector(".meeting-row-meta")).click();
    await flush();
    expect(mocks.openDetailModal).not.toHaveBeenCalled();
    selection.mockRestore();
  }

  it("renders empty, current, next, future, past, phone and unsafe URL cases", async () => {
    await renderEmptyAndCurrentSchedule();
    renderNextMeeting();
    await renderFutureMeetings();
    renderPastMeetings();
    await renderPhoneAndUnsafeUrlMeetings();
  });
});

describe("card grid", () => {
  it("renders empty and populated grids and handles delete, referral, edit, click, and mouse events", async () => {
    const root = document.createElement("div");
    const launch = document.createElement("button");
    launch.id = "btn-new-process";
    launch.addEventListener("click", vi.fn());
    document.body.append(launch);
    renderCardGrid(root, []);
    expect(root.querySelector(".empty-state")).not.toBeNull();
    /** @type {HTMLElement} */ (root.querySelector(".btn-create-first-process")).click();
    renderCardGrid(root, [
      {
        id: "j1",
        company_name: "Acme",
        position_title: "Engineer",
        status: "ongoing",
        salary_type: "unknown",
        is_referral: 0,
        recruiter_type: "none",
        total_stages_count: 0,
      },
    ]);
    const card = /** @type {HTMLElement} */ (root.querySelector(".process-card"));
    expect(card).not.toBeNull();
    card.getBoundingClientRect = () => /** @type {any} */ ({ left: 5, top: 6, width: 100, height: 80 });
    card.dispatchEvent(new MouseEvent("mousemove", { clientX: 15, clientY: 26 }));
    expect(card.style.getPropertyValue("--mouse-x")).toBe("10px");
    card.querySelector(".editable-card-company").dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    const edit = card.querySelector("input");
    edit.value = "New Co";
    edit.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
    card
      .querySelector(".editable-card-referral")
      .dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true }));
    /** @type {HTMLElement} */ (card.querySelector(".btn-card-delete")).click();
    /** @type {HTMLElement} */ (root.querySelector(".quick-add-card")).click();
    card.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await flush();
    expect(mocks.api.updateJob).toHaveBeenCalled();
    expect(mocks.api.deleteJob).toHaveBeenCalledWith("j1");
    expect(mocks.openDetailModal).toHaveBeenCalled();
  });
});
