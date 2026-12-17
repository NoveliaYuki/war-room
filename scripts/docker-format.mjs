import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { dirname, relative, resolve } from 'node:path';
import { collectModuleGoFiles } from './go-files.mjs';
import { runIfEntryPoint, spawnProcess } from './main-module.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/**
 * Formats the Go sources inside the Docker test container, then removes the compose project.
 * @param {{ repoRoot?: string, projectName?: string, spawn?: import('./main-module.mjs').SpawnFunction, error?: (message: string) => void }} [deps] - Overridable inputs and outputs.
 * @returns {Promise<number>} The process exit code.
 */
export async function runDockerFormat({
  repoRoot = root,
  projectName = `war-room-format-${process.pid}-${randomUUID().slice(0, 8)}`,
  spawn = spawnProcess,
  error = console.error,
} = {}) {
  const files = (await collectModuleGoFiles(repoRoot)).map((file) => relative(repoRoot, file));
  const compose = ['compose', '--profile', 'test', '--project-name', projectName];
  const options = { cwd: repoRoot, stdio: 'inherit' };
  const format = spawn('docker', [
    ...compose,
    'run', '--build', '--rm', '--no-deps',
    '--volume', `${repoRoot}:/workspace`, '--workdir', '/workspace',
    'test', 'gofmt', '-w', ...files,
  ], options);
  const cleanup = spawn('docker', [...compose, 'down', '-v'], options);

  let code = 0;
  if (format.error) {
    error(`Could not start Docker-based Go formatter: ${format.error.message}`);
    code = 1;
  } else if (format.status !== 0) {
    code = format.status ?? 1;
  }
  if (cleanup.error || cleanup.status !== 0) {
    if (cleanup.error) error(`Could not clean up formatter project: ${cleanup.error.message}`);
    code = 1;
  }
  return code;
}

await runIfEntryPoint(import.meta.url, runDockerFormat);
