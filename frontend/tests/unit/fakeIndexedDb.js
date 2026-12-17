/**
 * @fileoverview Minimal in-memory IndexedDB used by the attachment store tests.
 * It models only open, upgrade, one-store transactions and request results.
 */

/** @typedef {"error" | "abort" | null} TransactionFailure */
/** @typedef {{ failOpen: boolean, failTransaction: TransactionFailure, opened: number, closed: number, upgraded: number, modes: string[] }} FakeControl */

/**
 * Builds a transaction that settles after the caller has attached its handlers.
 * @param {FakeControl} control - Failure switches and counters of the fake.
 * @param {Map<string, unknown>} records - Store contents the transaction works on.
 * @param {string} mode - Requested transaction mode.
 * @returns {Record<string, any>} Fake transaction.
 */
function createTransaction(control, records, mode) {
  const snapshot = new Map(records);
  control.modes.push(mode);
  const transaction = {
    oncomplete: null,
    onerror: null,
    onabort: null,
    objectStore: () => ({
      put: (value, key) => {
        records.set(key, value);
        return { result: key };
      },
      get: (key) => ({ result: records.get(key) }),
      delete: (key) => {
        records.delete(key);
        return { result: undefined };
      },
      clear: () => {
        records.clear();
        return { result: undefined };
      },
    }),
  };
  queueMicrotask(() => {
    if (!control.failTransaction) {
      transaction.oncomplete?.();
      return;
    }
    records.clear();
    snapshot.forEach((value, key) => records.set(key, value));
    (control.failTransaction === "abort" ? transaction.onabort : transaction.onerror)?.();
  });
  return transaction;
}

/**
 * Starts opening a database and settles the request on a microtask, creating it on first use.
 * @param {FakeControl} control - Failure switches and counters of the fake.
 * @param {Map<string, Map<string, Map<string, unknown>>>} databases - Databases created so far, by name.
 * @param {string} name - Database name.
 * @returns {Record<string, any>} Fake open request.
 */
function openDatabase(control, databases, name) {
  const request = { result: undefined, onsuccess: null, onerror: null, onupgradeneeded: null };
  queueMicrotask(() => {
    if (control.failOpen) {
      request.onerror?.();
      return;
    }
    const isNew = !databases.has(name);
    const stores = databases.get(name) ?? new Map();
    databases.set(name, stores);
    request.result = {
      createObjectStore: (storeName) => stores.set(storeName, new Map()),
      transaction: (storeName, mode) => createTransaction(control, stores.get(storeName), mode),
      close: () => {
        control.closed += 1;
      },
    };
    if (isNew) {
      control.upgraded += 1;
      request.onupgradeneeded?.();
    }
    control.opened += 1;
    request.onsuccess?.();
  });
  return request;
}

/**
 * Creates an IndexedDB factory with inspectable stored records and failure switches.
 * @returns {{
 *   factory: { open: (name: string, version?: number) => Record<string, any> },
 *   databases: Map<string, Map<string, Map<string, unknown>>>,
 *   control: FakeControl,
 * }} Fake factory, its databases and its control state.
 */
export function createFakeIndexedDb() {
  /** @type {Map<string, Map<string, Map<string, unknown>>>} */
  const databases = new Map();
  /** @type {FakeControl} */
  const control = { failOpen: false, failTransaction: null, opened: 0, closed: 0, upgraded: 0, modes: [] };
  const factory = { open: (name) => openDatabase(control, databases, name) };
  return { factory, databases, control };
}
