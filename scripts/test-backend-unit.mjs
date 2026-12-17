import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const requiredCoverage = 95;
const backendDirectory = new URL('../backend/', import.meta.url);
const profileDirectory = new URL('../backend/coverage/', import.meta.url);
const profilePath = new URL('backend.out', profileDirectory);
const goCacheDirectory = mkdtempSync(join(tmpdir(), 'war-room-coverage-'));

try {
  mkdirSync(profileDirectory, { recursive: true });
  /** @type {import("node:child_process").ExecFileSyncOptions} */
  const commandOptions = {
    cwd: backendDirectory,
    stdio: 'inherit',
    env: { ...process.env, GOCACHE: process.env.GOCACHE || goCacheDirectory },
  };
  // One run over every package, including ./cmd/... and the in-process
  // integration tests, with every package counted as a coverage target.
  execFileSync('go', [
    'test', '-count=1', '-coverpkg=./...', `-coverprofile=${fileURLToPath(profilePath)}`, './...',
  ], commandOptions);

  const blocks = new Map();
  for (const line of readFileSync(profilePath, 'utf8').split('\n').slice(1)) {
    const fields = line.trim().split(' ');
    if (fields.length !== 3) continue;
    const key = `${fields[0]} ${fields[1]}`;
    const block = blocks.get(key) || { statements: Number(fields[1]), executions: 0 };
    block.executions += Number(fields[2]);
    blocks.set(key, block);
  }

  let statements = 0;
  let covered = 0;

  for (const block of blocks.values()) {
    statements += block.statements;
    if (block.executions > 0) covered += block.statements;
  }

  const coverage = statements === 0 ? 100 : (covered / statements) * 100;
  console.log(`Backend statement coverage: ${coverage.toFixed(4)}% (required: ${requiredCoverage}%)`);
  if (coverage < requiredCoverage) {
    const uncovered = [...blocks.entries()]
      .filter(([, block]) => block.executions === 0)
      .map(([key]) => key)
      .sort()
      .slice(0, 30);
    console.log(`First uncovered backend blocks:\n${uncovered.join('\n')}`);
    process.exitCode = 1;
  }
} finally {
  rmSync(goCacheDirectory, { recursive: true, force: true });
}
