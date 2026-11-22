// SPDX-License-Identifier: Apache-2.0
//
// Locations the harness reads and writes, all derived from this file's
// position so that the harness works from any current directory.

import path from 'node:path';

/** fork/test/ */
export const harnessDir = path.resolve(import.meta.dirname, '..');
/** fork/ */
export const forkDir = path.dirname(harnessDir);
/** The repository root. */
export const repoRoot = path.dirname(forkDir);

/**
 * Downloads (TensorFlow archives, CUDA libraries). Shared with the package
 * build later, hence under fork/ rather than fork/test/. Git-ignored.
 */
export const cacheDir = path.join(forkDir, '.cache');

/**
 * Scratch space: one folder per run, holding the exported source and its
 * build. It must sit inside fork/test/ so that Node, walking up from the
 * exported source, finds the harness's node_modules (one shared copy of
 * tfjs-core, which the backend registry relies on). Git-ignored.
 */
export const workRoot = path.join(harnessDir, '.work');

/** Result and log files of runs. Git-ignored. */
export const resultsDir = path.join(harnessDir, 'results');

/** The module preloaded into the test process. */
export const reporterPath = path.join(harnessDir, 'src', 'reporter.cjs');

/** The script that runs a command in the build container. */
export const dockerRunScript = path.join(forkDir, 'docker', 'run.sh');

/**
 * Converts a host path inside the repository to its path in the build
 * container, where the repository is mounted at /work.
 */
export function containerPath(hostPath: string): string {
  const relative = path.relative(repoRoot, hostPath);
  if (relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new Error(`${hostPath} is outside the repository, so the build ` +
                    `container cannot see it`);
  }
  return path.posix.join('/work', ...relative.split(path.sep));
}

/**
 * Rewrites a path inside the repository as "<repo>/...", leaving others
 * alone. Results are committed as baselines, so they must not carry the
 * user's home folder, and they should compare equal across clones.
 */
export function portablePath(file: string): string {
  const prefix = repoRoot + path.sep;
  return file.startsWith(prefix) ? '<repo>/' + file.slice(prefix.length) :
                                   file;
}
