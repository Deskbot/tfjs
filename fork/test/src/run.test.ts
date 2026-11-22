// SPDX-License-Identifier: Apache-2.0

import assert from 'node:assert/strict';
import {test} from 'node:test';

import {checkCombination, validateLabel} from './run.ts';

test('checkCombination_forkWithItsOwnLibraries_accepted', () => {
  for (const cuda of ['package', 'system', 'image:nvidia/cuda:12.9.1-cudnn-devel-ubuntu24.04']) {
    assert.doesNotThrow(() => checkCombination(
        {packageName: 'bridge-for-tensorflow-to-node', tensorflow: 'package', cuda}));
  }
});

test('checkCombination_forkWithUpstreamTensorFlow_throws', () => {
  assert.throws(() => checkCombination({packageName: 'bridge-for-tensorflow-to-node',
                                        tensorflow: 'libtensorflow:gpu-2.9.1', cuda: 'package'}),
                /use --tensorflow package/);
});

test('checkCombination_upstreamWithPackageLibraries_throws', () => {
  assert.throws(() => checkCombination(
                    {packageName: 'tfjs-node-gpu', tensorflow: 'package', cuda: 'system'}),
                /only for bridge-for-tensorflow-to-node/);
  assert.throws(() => checkCombination({packageName: 'tfjs-node-gpu',
                                        tensorflow: 'libtensorflow:gpu-2.9.1', cuda: 'package'}),
                /--cuda package is only for/);
});

test('validateLabel_unsafeCharacters_throws', () => {
  assert.doesNotThrow(() => validateLabel('fork-tf2.21_gpu'));
  assert.throws(() => validateLabel('../escape'), /may only contain/);
});
