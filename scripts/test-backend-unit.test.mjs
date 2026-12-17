/** @fileoverview Tests for the backend coverage command, which runs against a fake Go toolchain. */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { parseProfile, requiredCoverage, runBackendCoverage, statementCoverage } from "./test-backend-unit.mjs";
import { createToolSandbox } from "./testing/fake-tools.mjs";

const script = fileURLToPath(new URL("./test-backend-unit.mjs", import.meta.url));

const HEADER = "mode: set";
const COVERED_PROFILE = [
  HEADER,
  "war-room/pkg/a.go:1.1,2.2 10 1",
  "war-room/pkg/a.go:3.1,4.2 10 0",
  "war-room/pkg/a.go:3.1,4.2 10 2",
  "war-room/pkg/b.go:1.1,2.2 80 1",
  "",
].join("\n");
const BELOW_FLOOR_PROFILE = [
  HEADER,
  "war-room/pkg/a.go:1.1,2.2 90 1",
  "war-room/pkg/z.go:9.1,9.9 5 0",
  "war-room/pkg/c.go:1.1,2.2 5 0",
  "",
].join("\n");

/**
 * Creates a temporary directory removed when the test ends.
 * @param {import('node:test').TestContext} t - The test context that removes the directory.
 * @returns {string} The directory path.
 */
function temporaryDirectory(t) {
  const directory = mkdtempSync(join(tmpdir(), "war-room-backend-unit-test-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
}

/**
 * Runs the coverage command with every dependency recorded in memory.
 * @param {{ spawnResult?: object, profile?: string | Error, cache?: string | undefined }} [options] - What the fake process, the coverage file, and the Go cache setting return.
 * @returns {{ code: number, events: any[], logs: string[], errors: string[] }} The exit code, the recorded events, and the output.
 */
function run({ spawnResult = { status: 0 }, profile = COVERED_PROFILE, cache = undefined } = {}) {
  const events = [];
  const logs = [];
  const errors = [];
  const code = runBackendCoverage({
    spawn: (command, args, options) => {
      events.push({ type: "spawn", command, args, options });
      return spawnResult;
    },
    fs: {
      mkdtempSync: (prefix) => {
        events.push({ type: "mkdtemp", prefix });
        return `${prefix}cache`;
      },
      mkdirSync: (directory, options) => events.push({ type: "mkdir", directory, options }),
      readFileSync: (file, encoding) => {
        events.push({ type: "read", file, encoding });
        if (profile instanceof Error) throw profile;
        return profile;
      },
      rmSync: (directory, options) => events.push({ type: "rm", directory, options }),
    },
    log: (message) => logs.push(message),
    error: (message) => errors.push(message),
    getGoCache: () => cache,
    setGoCache: (directory) => events.push({ type: "cache", directory }),
    tempRoot: "/tmp/root/",
    backend: "/repo/backend",
    profile: "/repo/backend/coverage/backend.out",
  });
  return { code, events, logs, errors };
}

test("merges the blocks that every test binary repeats in the profile", () => {
  const blocks = parseProfile(COVERED_PROFILE);

  assert.equal(blocks.size, 3);
  assert.deepEqual(blocks.get("war-room/pkg/a.go:3.1,4.2 10"), { statements: 10, executions: 2 });
});

test("ignores the header and lines that are not coverage blocks", () => {
  const blocks = parseProfile(`${HEADER}\nnot-a-block\n\nwar-room/x.go:1.1,2.2 4 1\n`);

  assert.deepEqual([...blocks.keys()], ["war-room/x.go:1.1,2.2 4"]);
});

test("counts a statement as covered once any binary ran it", () => {
  assert.equal(statementCoverage(parseProfile(COVERED_PROFILE)), 100);
  assert.equal(statementCoverage(parseProfile(BELOW_FLOOR_PROFILE)), 90);
});

test("treats a profile without statements as fully covered", () => {
  assert.equal(statementCoverage(parseProfile(`${HEADER}\n`)), 100);
});

test("passes and reports the coverage when the profile meets the floor", () => {
  const { code, events, logs, errors } = run();

  assert.equal(code, 0);
  assert.deepEqual(logs, [`Backend statement coverage: 100.0000% (required: ${requiredCoverage}%)`]);
  assert.deepEqual(errors, []);
  assert.deepEqual(
    events.find((event) => event.type === "spawn"),
    {
      type: "spawn",
      command: "go",
      args: ["test", "-count=1", "-coverpkg=./...", "-coverprofile=/repo/backend/coverage/backend.out", "./..."],
      options: { cwd: "/repo/backend", stdio: "inherit" },
    },
  );
});

test("prepares the profile directory and removes the temporary build cache afterwards", () => {
  const { events } = run();

  assert.deepEqual(
    events.map((event) => event.type),
    ["mkdtemp", "cache", "mkdir", "spawn", "read", "cache", "rm"],
  );
  assert.deepEqual(events[0], { type: "mkdtemp", prefix: "/tmp/root/war-room-coverage-" });
  assert.deepEqual(events[1], { type: "cache", directory: "/tmp/root/war-room-coverage-cache" });
  assert.deepEqual(events[2], { type: "mkdir", directory: "/repo/backend/coverage", options: { recursive: true } });
  assert.deepEqual(events[4], { type: "read", file: "/repo/backend/coverage/backend.out", encoding: "utf8" });
  assert.deepEqual(events[5], { type: "cache", directory: undefined });
  assert.deepEqual(events[6], {
    type: "rm",
    directory: "/tmp/root/war-room-coverage-cache",
    options: { recursive: true, force: true },
  });
});

test("keeps the build cache the caller configured", () => {
  const { code, events } = run({ cache: "/home/me/go-cache" });

  assert.equal(code, 0);
  assert.deepEqual(
    events.map((event) => event.type),
    ["mkdtemp", "mkdir", "spawn", "read", "rm"],
  );
});

test("fails and lists the first uncovered blocks when the coverage is below the floor", () => {
  const { code, logs, errors } = run({ profile: BELOW_FLOOR_PROFILE });

  assert.equal(code, 1);
  assert.deepEqual(errors, []);
  assert.deepEqual(logs, [
    `Backend statement coverage: 90.0000% (required: ${requiredCoverage}%)`,
    "First uncovered backend blocks:\nwar-room/pkg/c.go:1.1,2.2 5\nwar-room/pkg/z.go:9.1,9.9 5",
  ]);
});

test("lists at most thirty uncovered blocks", () => {
  const lines = Array.from({ length: 40 }, (_, index) => `war-room/pkg/f.go:${index + 1}.1,${index + 1}.9 1 0`);
  const { logs } = run({ profile: [HEADER, ...lines, ""].join("\n") });

  assert.equal(logs[1].split("\n").length, 31);
});

test("accepts coverage exactly at the floor", () => {
  const profile = [HEADER, "war-room/a.go:1.1,2.2 95 1", "war-room/b.go:1.1,2.2 5 0", ""].join("\n");
  const { code, logs } = run({ profile });

  assert.equal(code, 0);
  assert.deepEqual(logs, ["Backend statement coverage: 95.0000% (required: 95%)"]);
});

test("fails without reading the profile when the Go tests fail", () => {
  const { code, events, errors, logs } = run({ spawnResult: { status: 2 } });

  assert.equal(code, 1);
  assert.deepEqual(errors, ["Go tests failed with exit code 2."]);
  assert.deepEqual(logs, []);
  assert.ok(!events.some((event) => event.type === "read"));
  assert.deepEqual(
    events.slice(-2).map((event) => event.type),
    ["cache", "rm"],
  );
});

test("fails when Go cannot be started", () => {
  const { code, errors, events } = run({ spawnResult: { status: null, error: new Error("spawn go ENOENT") } });

  assert.equal(code, 1);
  assert.deepEqual(errors, ["Could not start the Go tests: spawn go ENOENT"]);
  assert.ok(!events.some((event) => event.type === "read"));
  assert.equal(events.at(-1).type, "rm");
});

test("fails when the coverage profile is missing", () => {
  const { code, errors, logs, events } = run({ profile: new Error("ENOENT: no such file or directory") });

  assert.equal(code, 1);
  assert.deepEqual(errors, [
    "Could not read the coverage profile /repo/backend/coverage/backend.out: ENOENT: no such file or directory",
  ]);
  assert.deepEqual(logs, []);
  assert.equal(events.at(-1).type, "rm");
});

test("runs the real process starter and file system against a fake go on the path", (t) => {
  const sandbox = createToolSandbox();
  t.after(sandbox.cleanup);
  sandbox.install("go", { profile: COVERED_PROFILE });
  const directory = temporaryDirectory(t);
  const profile = join(directory, "nested", "backend.out");
  const logs = [];
  const previousPath = process.env.PATH;
  const previousCache = process.env.GOCACHE;
  delete process.env.GOCACHE;
  process.env.PATH = sandbox.env.PATH;
  t.after(() => {
    process.env.PATH = previousPath;
    if (previousCache === undefined) delete process.env.GOCACHE;
    else process.env.GOCACHE = previousCache;
  });

  const code = runBackendCoverage({ backend: directory, profile, log: (message) => logs.push(message) });

  assert.equal(code, 0);
  assert.equal(readFileSync(profile, "utf8"), COVERED_PROFILE);
  assert.deepEqual(logs, [`Backend statement coverage: 100.0000% (required: ${requiredCoverage}%)`]);
  assert.deepEqual(sandbox.calls("go"), [["test", "-count=1", "-coverpkg=./...", `-coverprofile=${profile}`, "./..."]]);
  assert.equal(process.env.GOCACHE, undefined);
});

test("the real build cache setting is kept when the caller configured one", (t) => {
  const sandbox = createToolSandbox();
  t.after(sandbox.cleanup);
  sandbox.install("go", { profile: COVERED_PROFILE });
  const directory = temporaryDirectory(t);
  const previousPath = process.env.PATH;
  const previousCache = process.env.GOCACHE;
  process.env.GOCACHE = join(directory, "cache");
  process.env.PATH = sandbox.env.PATH;
  t.after(() => {
    process.env.PATH = previousPath;
    if (previousCache === undefined) delete process.env.GOCACHE;
    else process.env.GOCACHE = previousCache;
  });

  const code = runBackendCoverage({ backend: directory, profile: join(directory, "backend.out"), log: () => {} });

  assert.equal(code, 0);
  assert.equal(process.env.GOCACHE, join(directory, "cache"));
});

test("the command line exits with a failure when the Go tests fail", (t) => {
  const sandbox = createToolSandbox();
  t.after(sandbox.cleanup);
  sandbox.install("go", { exitCodes: [3] });

  const result = spawnSync(process.execPath, [script], { encoding: "utf8", env: sandbox.env });

  assert.equal(result.status, 1);
  assert.match(result.stderr, /Go tests failed with exit code 3\./);
  assert.deepEqual(
    sandbox.calls("go").map((call) => call.slice(0, 3)),
    [["test", "-count=1", "-coverpkg=./..."]],
  );
});

test("importing the module does not start the Go tests", (t) => {
  const sandbox = createToolSandbox();
  t.after(sandbox.cleanup);
  sandbox.install("go");

  const result = spawnSync(
    process.execPath,
    ["--input-type=module", "-e", `await import(${JSON.stringify(`file://${script}`)})`],
    {
      encoding: "utf8",
      env: sandbox.env,
    },
  );

  assert.equal(result.status, 0);
  assert.equal(existsSync(join(sandbox.dir, "go.log")), false);
});
