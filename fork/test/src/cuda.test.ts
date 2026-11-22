// SPDX-License-Identifier: Apache-2.0

import assert from 'node:assert/strict';
import {test} from 'node:test';

import {imageCacheName, parseCudaSpec} from './cuda.ts';

test('parseCudaSpec_keywords_returnsKind', () => {
  assert.deepEqual(parseCudaSpec('none'), {kind: 'none'});
  assert.deepEqual(parseCudaSpec('system'), {kind: 'system'});
});

test('parseCudaSpec_dir_keepsPath', () => {
  assert.deepEqual(parseCudaSpec('dir:/opt/cuda/lib64'),
                   {kind: 'dir', path: '/opt/cuda/lib64'});
});

test('parseCudaSpec_imageWithTag_keepsWholeReference', () => {
  // Only the first colon separates the kind, so the tag's colon survives.
  assert.deepEqual(
      parseCudaSpec('image:nvidia/cuda:11.2.2-cudnn8-runtime-ubuntu20.04'),
      {kind: 'image', image: 'nvidia/cuda:11.2.2-cudnn8-runtime-ubuntu20.04'});
});

test('parseCudaSpec_unknownOrEmpty_throws', () => {
  for (const spec of ['', 'latest', 'dir:', 'image:', 'pip:12']) {
    assert.throws(() => parseCudaSpec(spec), /Unrecognised --cuda/, spec);
  }
});

test('imageCacheName_imageReference_replacesUnsafeCharacters', () => {
  assert.equal(imageCacheName('nvidia/cuda:11.2.2-cudnn8-runtime'),
               'nvidia_cuda_11.2.2-cudnn8-runtime');
});
