// SPDX-License-Identifier: Apache-2.0
'use strict';

// Arithmetic on benchmark measurements, kept apart from benchmark.cjs so
// that it can be tested without TensorFlow.

/** Median, minimum, maximum and mean of a list of timings, in ms. */
function summarise(ms) {
  if (ms.length === 0) throw new Error('No timings to summarise');
  const sorted = [...ms].sort((a, b) => a - b);
  const middle = sorted.length / 2;
  const median = sorted.length % 2 === 1 ?
      sorted[Math.floor(middle)] :
      (sorted[middle - 1] + sorted[middle]) / 2;
  const mean = ms.reduce((sum, value) => sum + value, 0) / ms.length;
  const round = value => Math.round(value * 100) / 100;
  return {
    medianMs: round(median),
    minMs: round(sorted[0]),
    maxMs: round(sorted[sorted.length - 1]),
    meanMs: round(mean),
  };
}

/** Largest absolute difference between two equally long arrays. */
function maxAbsDifference(a, b) {
  if (a.length !== b.length) {
    throw new Error(`Cannot compare arrays of length ${a.length} and ${b.length}`);
  }
  let max = 0;
  for (let i = 0; i < a.length; i++) {
    const difference = Math.abs(a[i] - b[i]);
    // A NaN on either side is a failure, and NaN fails every `<=` check.
    if (Number.isNaN(difference)) return NaN;
    if (difference > max) max = difference;
  }
  return max;
}

module.exports = {maxAbsDifference, summarise};
