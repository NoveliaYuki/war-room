import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { runDockerFormat } from './docker-format.mjs';
import { createToolSandbox } from './testing/fake-tools.mjs';

const script = join(import.meta.dirname, 'docker-format.mjs');

/** Creates a repository with one Go file per module. */
function createRepository(t) {
  const repoRoot = mkdtempSync(join(tmpdir(), 'war-room-docker-format-'));
  t.after(() => rmSync(repoRoot, { recursive: true, force: true }));
  mkdirSync(join(repoRoot, 'backend'));
  mkdirSync(join(repoRoot, 'e2e'));
  writeFileSync(join(repoRoot, 'backend/main.go'), '');
  writeFileSync(join(repoRoot, 'e2e/page.go'), '');
  return repoRoot;
}

/** Runs the formatter with fake docker results, one per invocation. */
async function run(t, results) {
  const repoRoot = createRepository(t);
  const calls = [];
  const errors = [];
  const code = await runDockerFormat({
    repoRoot,
    projectName: 'format-test',
    spawn: (command, args, options) => {
      calls.push({ command, args, options });
      return results[calls.length - 1];
    },
    error: (message) => errors.push(message),
  });
  return { repoRoot, calls, errors, code };
}

test('formats the relative Go file paths in the test container with the repository mounted', async (t) => {
  const { repoRoot, calls } = await run(t, [{ status: 0 }, { status: 0 }]);

  assert.equal(calls[0].command, 'docker');
  assert.deepEqual(calls[0].args, [
    'compose', '--profile', 'test', '--project-name', 'format-test',
    'run', '--build', '--rm', '--no-deps',
    '--volume', `${repoRoot}:/workspace`, '--workdir', '/workspace',
    'test', 'gofmt', '-w', 'backend/main.go', 'e2e/page.go',
  ]);
  assert.equal(calls[0].options.cwd, repoRoot);
});

test('removes the compose project and its volumes after formatting', async (t) => {
  const { calls, code } = await run(t, [{ status: 0 }, { status: 0 }]);

  assert.equal(code, 0);
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[1].args, ['compose', '--profile', 'test', '--project-name', 'format-test', 'down', '-v']);
});

test('forwards the formatter exit status and still cleans up', async (t) => {
  const { calls, code } = await run(t, [{ status: 3 }, { status: 0 }]);

  assert.equal(code, 3);
  assert.equal(calls.length, 2);
});

test('fails with 1 when the formatter was stopped by a signal', async (t) => {
  const { code } = await run(t, [{ status: null }, { status: 0 }]);

  assert.equal(code, 1);
});

test('reports a Docker that cannot be started', async (t) => {
  const { code, errors } = await run(t, [{ error: new Error('spawn docker ENOENT') }, { status: 0 }]);

  assert.equal(code, 1);
  assert.deepEqual(errors, ['Could not start Docker-based Go formatter: spawn docker ENOENT']);
});

test('fails when the cleanup command exits with an error status', async (t) => {
  const { code, errors } = await run(t, [{ status: 0 }, { status: 1 }]);

  assert.equal(code, 1);
  assert.deepEqual(errors, []);
});

test('reports a cleanup command that cannot be started', async (t) => {
  const { code, errors } = await run(t, [{ status: 0 }, { error: new Error('boom') }]);

  assert.equal(code, 1);
  assert.deepEqual(errors, ['Could not clean up formatter project: boom']);
});

test('the command line runs docker twice with a unique compose project name', (t) => {
  const sandbox = createToolSandbox();
  t.after(sandbox.cleanup);
  sandbox.install('docker');

  const result = spawnSync(process.execPath, [script], { encoding: 'utf8', env: sandbox.env });

  assert.equal(result.status, 0);
  const [format, cleanup] = sandbox.calls('docker');
  const projectName = format[format.indexOf('--project-name') + 1];
  assert.match(projectName, /^war-room-format-\d+-[0-9a-f]{8}$/);
  assert.deepEqual(cleanup.slice(-3), [projectName, 'down', '-v']);
  const files = format.slice(format.indexOf('-w') + 1);
  assert.ok(files.length > 0 && files.every((file) => file.endsWith('.go') && /^(backend|e2e)\//.test(file)));
});

test('the command line exits with the status of the formatter', (t) => {
  const sandbox = createToolSandbox();
  t.after(sandbox.cleanup);
  sandbox.install('docker', { exitCodes: [4, 0] });

  const result = spawnSync(process.execPath, [script], { encoding: 'utf8', env: sandbox.env });

  assert.equal(result.status, 4);
  assert.equal(sandbox.calls('docker').length, 2);
});
