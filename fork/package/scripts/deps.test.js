// SPDX-License-Identifier: Apache-2.0
'use strict';

const assert = require('node:assert/strict');
const {test} = require('node:test');

const {cudaMode, isDirectoryEntry, isNeededNvidiaFile, isNeededTensorFlowFile} =
    require('./deps.js');

test('isNeededNvidiaFile_runtimeFiles_selected', () => {
  for (const name of ['nvidia/cudnn/lib/libcudnn.so.9',
                      'nvidia/cuda_nvcc/bin/ptxas',
                      'nvidia/cuda_nvcc/nvvm/libdevice/libdevice.10.bc']) {
    assert.equal(isNeededNvidiaFile(name), true, name);
  }
});

test('isNeededNvidiaFile_buildOnlyAndPythonFiles_skipped', () => {
  for (const name of ['nvidia/cudnn/include/cudnn.h',
                      'nvidia/cuda_runtime/lib/libcudart_static.a',
                      'nvidia/cudnn/__init__.py',
                      'nvidia/cudnn/lib/__pycache__/x.pyc',
                      'nvidia_cudnn_cu12-9.28.1.4.dist-info/METADATA']) {
    assert.equal(isNeededNvidiaFile(name), false, name);
  }
});

test('isNeededTensorFlowFile_librariesAndCApiHeaders_selected', () => {
  for (const name of ['tensorflow/libtensorflow_cc.so.2',
                      'tensorflow/include/tensorflow/c/eager/c_api.h',
                      'tensorflow/include/tsl/platform/ctstring.h',
                      'tensorflow/include/xla/tsl/c/tsl_status.h']) {
    assert.equal(isNeededTensorFlowFile(name), true, name);
  }
});

test('isNeededTensorFlowFile_pythonAndOtherHeaders_skipped', () => {
  for (const name of ['tensorflow/python/_pywrap_tfe.so',
                      'tensorflow/include/tensorflow/core/framework/tensor.h',
                      'tensorflow/include/tsl/platform/env.h']) {
    assert.equal(isNeededTensorFlowFile(name), false, name);
  }
});

test('cudaMode_unset_defaultsToDownload', () => {
  assert.equal(cudaMode({}), 'download');
  assert.equal(cudaMode({TFJS_NODE_GPU_CONTINUED_CUDA: 'system'}), 'system');
});

test('cudaMode_unknownValue_throws', () => {
  assert.throws(() => cudaMode({TFJS_NODE_GPU_CONTINUED_CUDA: 'auto'}), /must be "download" or "system"/);
});

test('isDirectoryEntry_folderAndFileNames_toldApart', () => {
  // Wheels list some folders as entries of their own, such as
  // tensorflow/include/tensorflow/c/; they have no data to unpack.
  assert.equal(isDirectoryEntry('tensorflow/include/tensorflow/c/'), true);
  assert.equal(isDirectoryEntry('tensorflow/include/tensorflow/c/c_api.h'), false);
});
