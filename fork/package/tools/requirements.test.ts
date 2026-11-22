// SPDX-License-Identifier: Apache-2.0

import assert from 'node:assert/strict';
import {test} from 'node:test';

import {compareVersions, parseRequirement, satisfies} from './requirements.ts';

test('parseRequirement_extraWithRange_parsesAllParts', () => {
  assert.deepEqual(
      parseRequirement('nvidia-cublas-cu12<13.0,>=12.5.3.2; extra == "and-cuda"'),
      {
        name: 'nvidia-cublas-cu12',
        specifiers: [{op: '<', version: '13.0'}, {op: '>=', version: '12.5.3.2'}],
        extra: 'and-cuda',
      });
});

test('parseRequirement_noVersionNoMarker_returnsBareName', () => {
  assert.deepEqual(parseRequirement('nvidia-cublas-cu12'),
                   {name: 'nvidia-cublas-cu12', specifiers: [], extra: null});
});

test('parseRequirement_otherMarker_isSetAside', () => {
  // A platform marker means "not for every machine"; it must not be
  // mistaken for an unconditional dependency.
  const requirement =
      parseRequirement('tensorflow-io-gcs-filesystem>=0.23.1; python_version < "3.12"');

  assert.equal(requirement.extra, '<python_version < "3.12">');
});

test('parseRequirement_andCudaWithExtraConditions_throws', () => {
  assert.throws(
      () => parseRequirement('nvidia-nccl-cu12; extra == "and-cuda" and sys_platform == "linux"'),
      /Unsupported marker/);
});

test('compareVersions_differentLengthsAndTwoDigitParts_ordersNumerically', () => {
  assert.ok(compareVersions('12.10', '12.9') > 0);
  assert.equal(compareVersions('12.5', '12.5.0'), 0);
});

test('compareVersions_preRelease_throws', () => {
  assert.throws(() => compareVersions('2.22.0rc0', '2.21.0'), /Not a release/);
});

test('satisfies_range_includesLowerExcludesUpper', () => {
  const range = [{op: '<', version: '13.0'}, {op: '>=', version: '12.5'}] as const;

  assert.equal(satisfies('12.5', [...range]), true);
  assert.equal(satisfies('12.9.86', [...range]), true);
  assert.equal(satisfies('13.0', [...range]), false);
});

test('satisfies_preRelease_neverMatches', () => {
  assert.equal(satisfies('12.9.0rc1', [{op: '>=', version: '12.5'}]), false);
});

test('satisfies_compatibleRelease_staysWithinPrefix', () => {
  const spec = [{op: '~=', version: '9.3.0'}] as const;

  assert.equal(satisfies('9.3.7', [...spec]), true);
  assert.equal(satisfies('9.4.0', [...spec]), false);
});

test('satisfies_wildcard_matchesPrefix', () => {
  assert.equal(satisfies('12.4.1', [{op: '==', version: '12.*'}]), true);
  assert.equal(satisfies('13.0', [{op: '==', version: '12.*'}]), false);
});
