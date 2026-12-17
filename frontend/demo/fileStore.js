/** @fileoverview Browser-backed storage for the demo's attachment files, kept in IndexedDB. */

import { t } from "../public/js/i18n.js";

const DB_NAME = "war-room-demo-files-v1";

function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore("attachments");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(new Error(t("errors.fileStorageUnavailable")));
  });
}

function transact(mode, operation) {
  return openDatabase().then(
    (database) =>
      new Promise((resolve, reject) => {
        const transaction = database.transaction("attachments", mode);
        const store = transaction.objectStore("attachments");
        const result = operation(store);
        transaction.oncomplete = () => {
          database.close();
          resolve(result?.result);
        };
        transaction.onerror = () => {
          database.close();
          reject(new Error(t("errors.fileStorageFailed")));
        };
        transaction.onabort = () => {
          database.close();
          reject(new Error(t("errors.fileStorageFailed")));
        };
      }),
  );
}

/**
 * Saves one attachment blob under its record ID.
 * @param {string} id - Record ID of the attachment.
 * @param {Blob} blob - The file contents.
 * @returns {Promise<unknown>} Resolves when the file is stored.
 */
export function saveFile(id, blob) {
  return transact("readwrite", (store) => store.put(blob, id));
}

/**
 * Reads one stored attachment blob.
 * @param {string} id - Record ID of the attachment.
 * @returns {Promise<Blob | undefined>} The file, or undefined when none is stored.
 */
export function readFile(id) {
  return transact("readonly", (store) => store.get(id));
}

/**
 * Deletes one attachment blob.
 * @param {string} id - Record ID of the attachment.
 * @returns {Promise<unknown>} Resolves when the file is gone.
 */
export function deleteFile(id) {
  return transact("readwrite", (store) => store.delete(id));
}

/**
 * Replaces all stored attachments after a validated import.
 * @param {Iterable<[string, Blob]>} files - Record ID and contents of every attachment to keep.
 * @returns {Promise<unknown>} Resolves when the new files are stored.
 */
export function replaceFiles(files) {
  return transact("readwrite", (store) => {
    store.clear();
    for (const [id, blob] of files) store.put(blob, id);
  });
}
