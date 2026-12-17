/** @fileoverview Test helpers that put fake executables on the PATH and record how they were called. */

import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";

const CALL_MARKER = "---call---";

/**
 * Builds the shell script of a fake executable that records its arguments.
 * @param {string} name - The executable name, also the prefix of its log files.
 * @param {number[]} exitCodes - Exit code per invocation; the last one repeats.
 * @returns {string} The script text.
 */
function fakeToolScript(name, exitCodes) {
  const cases = exitCodes.map((code, index) => `${index}) exit ${code};;`).join(" ");
  const last = exitCodes.at(-1);
  return [
    "#!/bin/sh",
    'dir=$(dirname "$0")',
    `log="$dir/${name}.log"`,
    'touch "$log"',
    `n=$(grep -c '^${CALL_MARKER}$' "$log")`,
    `printf '%s\\n' '${CALL_MARKER}' "$@" >> "$log"`,
    `[ -s "$dir/${name}.stdout" ] && cat "$dir/${name}.stdout"`,
    `[ -s "$dir/${name}.stderr" ] && cat "$dir/${name}.stderr" >&2`,
    // A tool with a profile copies it to the path of a -coverprofile=<path> argument, like `go test`.
    `for arg in "$@"; do case $arg in -coverprofile=*) [ -f "$dir/${name}.profile" ] && cp "$dir/${name}.profile" "\${arg#-coverprofile=}";; esac; done`,
    `case $n in ${cases} *) exit ${last};; esac`,
    "",
  ].join("\n");
}

/**
 * Creates a temporary directory of fake executables to put first on PATH.
 * @returns {{
 *   dir: string,
 *   install: (name: string, options?: { exitCodes?: number[], stdout?: string, stderr?: string, profile?: string }) => void,
 *   calls: (name: string) => string[][],
 *   env: Record<string, string | undefined>,
 *   cleanup: () => void,
 * }} The sandbox; `env` is a minimal child environment that keeps coverage collection enabled.
 */
export function createToolSandbox() {
  const dir = mkdtempSync(join(tmpdir(), "war-room-fake-tools-"));
  return {
    dir,
    install(name, { exitCodes = [0], stdout = "", stderr = "", profile } = {}) {
      writeFileSync(join(dir, name), fakeToolScript(name, exitCodes));
      chmodSync(join(dir, name), 0o755);
      writeFileSync(join(dir, `${name}.stdout`), stdout);
      writeFileSync(join(dir, `${name}.stderr`), stderr);
      if (profile !== undefined) writeFileSync(join(dir, `${name}.profile`), profile);
    },
    calls(name) {
      const lines = readFileSync(join(dir, `${name}.log`), "utf8")
        .split("\n")
        .slice(0, -1);
      /** @type {string[][]} */
      const invocations = [];
      for (const line of lines) {
        if (line === CALL_MARKER) invocations.push([]);
        else invocations.at(-1).push(line);
      }
      return invocations;
    },
    env: {
      PATH: `${dir}${delimiter}${process.env.PATH}`,
      NODE_V8_COVERAGE: process.env.NODE_V8_COVERAGE,
    },
    cleanup() {
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
