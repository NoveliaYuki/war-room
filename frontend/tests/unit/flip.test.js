/**
 * @fileoverview Unit tests for closing the modal immediately when card transitions are not used.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { closeWithFlip } from "../../public/js/flip.js";

describe("modal visibility without card transitions", () => {
  let source, modal, backdrop;
  beforeEach(() => {
    document.body.innerHTML = '<div id="source"></div><div id="backdrop" class="active"><div id="modal"></div></div>';
    source = document.querySelector("#source");
    modal = document.querySelector("#modal");
    backdrop = document.querySelector("#backdrop");
    vi.useFakeTimers();
  });
  afterEach(() => vi.useRealTimers());

  it("finishes closing immediately even if the source card was removed", () => {
    source.remove();
    const complete = vi.fn();
    closeWithFlip(modal, backdrop, complete);
    expect(backdrop.classList.contains("active")).toBe(false);
    expect(complete).toHaveBeenCalledOnce();
    expect(modal.style.transform).toBe("");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("closes without a completion callback and leaves no inline opacity", () => {
    closeWithFlip(modal, backdrop, undefined);
    expect(backdrop.classList.contains("active")).toBe(false);
    expect(modal.style.opacity).toBe("");
  });
});
