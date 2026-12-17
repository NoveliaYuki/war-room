/** @fileoverview Runs the isolated Docker test stack until its test service exits, then removes the stack. */

import { runIfEntryPoint, spawnProcess } from "./main-module.mjs";

/**
 * Runs the Docker test stack and tears it down afterwards.
 * @param {{ spawn?: import('./main-module.mjs').SpawnFunction, error?: (message: string) => void }} [deps] - Overridable inputs and outputs.
 * @returns {number} The process exit code.
 */
export function runDockerTest({ spawn = spawnProcess, error = console.error } = {}) {
  const compose = ["compose", "--project-name", "war-room-precommit"];
  const options = { stdio: "inherit" };
  const run = spawn(
    "docker",
    [...compose, "up", "--build", "--abort-on-container-exit", "--exit-code-from", "test", "test"],
    options,
  );
  const cleanup = spawn("docker", [...compose, "down"], options);

  let code = 1;
  if (run.error) {
    error(`Could not start Docker test stack: ${run.error.message}`);
  } else {
    code = run.status ?? 1;
  }

  if (cleanup.error || cleanup.status !== 0) {
    if (cleanup.error) error(`Could not clean up Docker test stack: ${cleanup.error.message}`);
    if (code === 0) code = 1;
  }
  return code;
}

await runIfEntryPoint(import.meta.url, runDockerTest);
