/**
 * @fileoverview Unit tests for the CV library controls: the upload button and the download object URL.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { api } = vi.hoisted(() => ({
  api: {
    getCvVersions: vi.fn(),
    uploadCvVersion: vi.fn(),
    downloadCvVersion: vi.fn(),
    deleteCvVersion: vi.fn(),
  },
}));
vi.mock("../../public/js/api.js", () => ({ api }));
vi.mock("../../public/js/utils/toast.js", () => ({ showToast: vi.fn() }));
vi.mock("../../public/js/utils/confirmDialog.js", () => ({ confirmAction: vi.fn() }));

import { openCvLibrary } from "../../public/js/components/cvLibrary.js";

/**
 * Opens the CV library in the detail modal.
 * @returns {Promise<HTMLElement>} The detail modal after the library has rendered.
 */
async function openLibrary() {
  const modal = /** @type {HTMLElement} */ (document.querySelector("#detail-modal"));
  await openCvLibrary(modal, vi.fn());
  return modal;
}

describe("CV library controls", () => {
  beforeEach(() => {
    document.body.innerHTML = '<main class="app-container"></main><div id="detail-modal"></div>';
    api.getCvVersions
      .mockReset()
      .mockResolvedValue([{ id: "v1", version_number: 1, original_name: "CV.pdf", uploaded_at: 1_798_080_000 }]);
    api.downloadCvVersion.mockReset().mockResolvedValue(new Blob(["pdf"]));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("opens the file chooser when the upload button is pressed", async () => {
    const modal = await openLibrary();
    const input = /** @type {HTMLInputElement} */ (modal.querySelector("#cv-library-upload-file"));
    const chooser = vi.spyOn(input, "click").mockImplementation(() => {});

    /** @type {HTMLElement} */ (modal.querySelector("#btn-cv-library-upload")).click();

    expect(chooser).toHaveBeenCalledOnce();
  });

  it("releases the download object URL one second after the download starts", async () => {
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:cv-v1");
    const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    const modal = await openLibrary();
    vi.useFakeTimers();

    /** @type {HTMLElement} */ (modal.querySelector(".cv-version-download")).click();
    await vi.advanceTimersByTimeAsync(0);
    expect(revoke).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(999);
    expect(revoke).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(revoke).toHaveBeenCalledExactlyOnceWith("blob:cv-v1");
  });
});
