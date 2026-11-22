// SPDX-License-Identifier: Apache-2.0

import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {test} from 'node:test';

const {maxAbsDifference, summarise} =
    createRequire(import.meta.url)('./stats.cjs');

test('summarise_oddCount_takesMiddleValue', () => {
  assert.deepEqual(summarise([30, 10, 20]),
                   {medianMs: 20, minMs: 10, maxMs: 30, meanMs: 20});
});

test('summarise_evenCount_averagesMiddleValues', () => {
  assert.equal(summarise([4, 1, 3, 2]).medianMs, 2.5);
});

test('summarise_noTimings_throws', () => {
  assert.throws(() => summarise([]), /No timings/);
});

test('maxAbsDifference_differentValues_returnsLargestGap', () => {
  assert.equal(maxAbsDifference([1, 2, 3], [1, 2.5, 2]), 1);
});

test('maxAbsDifference_nanOnOneSide_returnsNaN', () => {
  // Given a backend that produced NaN, the check must fail rather than
  // ignore it (every comparison with NaN is false).
  assert.ok(Number.isNaN(maxAbsDifference([0, NaN], [0, 1])));
});

test('maxAbsDifference_differentLengths_throws', () => {
  assert.throws(() => maxAbsDifference([1], [1, 2]), /length/);
});
