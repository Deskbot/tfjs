// SPDX-License-Identifier: Apache-2.0

import assert from 'node:assert/strict';
import {test} from 'node:test';

import {parseGpuQuery} from './environment.ts';

test('parseGpuQuery_oneGpu_returnsItsFields', () => {
  const output = 'Example GPU, 100.20.30, 8.6, 12288\n';

  assert.deepEqual(parseGpuQuery(output), [{
    name: 'Example GPU',
    driverVersion: '100.20.30',
    computeCapability: '8.6',
    memoryMiB: 12288,
  }]);
});

test('parseGpuQuery_unexpectedFieldCount_throws', () => {
  assert.throws(() => parseGpuQuery('Example GPU, 100.20.30\n'),
                /Unexpected nvidia-smi line/);
});
