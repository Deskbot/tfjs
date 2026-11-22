// SPDX-License-Identifier: Apache-2.0

import assert from 'node:assert/strict';
import path from 'node:path';
import {test} from 'node:test';

import {containerPath, portablePath, repoRoot} from './paths.ts';

test('portablePath_insideRepository_replacesRepositoryRoot', () => {
  const file = path.join(repoRoot, 'fork', '.cache', 'libcudnn.so.8');

  assert.equal(portablePath(file), '<repo>/fork/.cache/libcudnn.so.8');
});

test('portablePath_outsideRepository_leavesPathAlone', () => {
  assert.equal(portablePath('/usr/lib/libcuda.so.1'), '/usr/lib/libcuda.so.1');
});

test('portablePath_siblingWithSamePrefix_leavesPathAlone', () => {
  // A folder whose name merely starts with the repository's name is outside it.
  const sibling = repoRoot + '-other/lib.so';

  assert.equal(portablePath(sibling), sibling);
});

test('containerPath_insideRepository_mapsUnderWork', () => {
  assert.equal(containerPath(path.join(repoRoot, 'fork', 'test')),
               '/work/fork/test');
});

test('containerPath_outsideRepository_throws', () => {
  assert.throws(() => containerPath('/tmp/elsewhere'), /outside the repository/);
});
