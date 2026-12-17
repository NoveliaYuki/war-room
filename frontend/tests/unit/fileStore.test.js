/**
 * @fileoverview Unit tests for the demo attachment file store, run over an in-memory IndexedDB.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeIndexedDb } from "./fakeIndexedDb.js";

/**
 * Loads the real attachment store module.
 * @returns {Promise<typeof import("../../demo/fileStore.js")>} The store module.
 */
async function loadFileStore() {
  return /** @type {Promise<typeof import("../../demo/fileStore.js")>} */ (import("../../demo/fileStore.js"));
}

const DB_NAME = "war-room-demo-files-v1";

describe("demo attachment file store", () => {
  /** @type {ReturnType<typeof createFakeIndexedDb>} */
  let fake;

  /**
   * Returns the persisted attachment records of the fake database.
   * @returns {Map<string, unknown>} Records keyed by attachment ID.
   */
  const stored = () => /** @type {Map<string, unknown>} */ (fake.databases.get(DB_NAME)?.get("attachments"));

  /** @type {{ saveFile: Function, readFile: Function, deleteFile: Function, replaceFiles: Function }} */
  let store;

  beforeEach(async () => {
    fake = createFakeIndexedDb();
    vi.stubGlobal("indexedDB", fake.factory);
    store = await loadFileStore();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("saves a blob under its record ID and reads the same blob back", async () => {
    const blob = new Blob(["offer letter"], { type: "application/pdf" });

    await expect(store.saveFile("attachment-1", blob)).resolves.toBe("attachment-1");

    expect(stored().get("attachment-1")).toBe(blob);
    await expect(store.readFile("attachment-1")).resolves.toBe(blob);
  });

  it("reads nothing for an ID that was never saved", async () => {
    await store.saveFile("attachment-1", new Blob(["x"]));

    await expect(store.readFile("missing")).resolves.toBeUndefined();
  });

  it("replaces the blob when the same ID is saved again", async () => {
    const newer = new Blob(["second"]);
    await store.saveFile("attachment-1", new Blob(["first"]));

    await store.saveFile("attachment-1", newer);

    expect([...stored().keys()]).toEqual(["attachment-1"]);
    await expect(store.readFile("attachment-1")).resolves.toBe(newer);
  });

  it("deletes only the requested attachment", async () => {
    const kept = new Blob(["kept"]);
    await store.saveFile("attachment-1", new Blob(["gone"]));
    await store.saveFile("attachment-2", kept);

    await expect(store.deleteFile("attachment-1")).resolves.toBeUndefined();

    expect([...stored().keys()]).toEqual(["attachment-2"]);
    await expect(store.readFile("attachment-1")).resolves.toBeUndefined();
    await expect(store.readFile("attachment-2")).resolves.toBe(kept);
  });

  it("treats deleting an unknown ID as a no-op", async () => {
    await store.saveFile("attachment-1", new Blob(["kept"]));

    await expect(store.deleteFile("missing")).resolves.toBeUndefined();

    expect([...stored().keys()]).toEqual(["attachment-1"]);
  });

  it("replaces every stored attachment with the imported set", async () => {
    const imported = new Blob(["imported"]);
    await store.saveFile("old-1", new Blob(["old"]));
    await store.saveFile("old-2", new Blob(["old"]));

    await expect(store.replaceFiles(new Map([["new-1", imported]]))).resolves.toBeUndefined();

    expect([...stored().keys()]).toEqual(["new-1"]);
    expect(stored().get("new-1")).toBe(imported);
  });

  it("empties the store when the imported set is empty", async () => {
    await store.saveFile("old-1", new Blob(["old"]));

    await store.replaceFiles(new Map());

    expect(stored().size).toBe(0);
  });

  it("opens the database for reading and writing with the matching transaction modes", async () => {
    const blob = new Blob(["x"]);

    await store.saveFile("a", blob);
    await store.readFile("a");
    await store.deleteFile("a");
    await store.replaceFiles(new Map());

    expect(fake.control.modes).toEqual(["readwrite", "readonly", "readwrite", "readwrite"]);
  });

  it("creates the attachments store once and closes every connection it opens", async () => {
    await store.saveFile("a", new Blob(["x"]));
    await store.readFile("a");
    await store.deleteFile("a");

    expect(fake.control.upgraded).toBe(1);
    expect(fake.control.opened).toBe(3);
    expect(fake.control.closed).toBe(3);
  });

  it("reports unavailable browser storage when the database cannot be opened", async () => {
    fake.control.failOpen = true;

    await expect(store.saveFile("a", new Blob(["x"]))).rejects.toThrow("Browser file storage is unavailable.");
    await expect(store.readFile("a")).rejects.toThrow("Browser file storage is unavailable.");
    expect(fake.control.opened).toBe(0);
  });

  it.each(["error", "abort"])(
    "reports a storage failure, closes the database and keeps old data when a transaction hits %s",
    async (failure) => {
      const original = new Blob(["original"]);
      await store.saveFile("a", original);
      const closedBefore = fake.control.closed;
      fake.control.failTransaction = /** @type {"error" | "abort"} */ (failure);

      await expect(store.replaceFiles(new Map([["b", new Blob(["new"])]]))).rejects.toThrow(
        "Browser file storage failed.",
      );

      expect(fake.control.closed).toBe(closedBefore + 1);
      expect([...stored().keys()]).toEqual(["a"]);
      expect(stored().get("a")).toBe(original);
    },
  );
});
