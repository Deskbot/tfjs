// SPDX-License-Identifier: Apache-2.0
'use strict';

/**
 * Facts about the current process that say what was really tested: the
 * TensorFlow version, whether TensorFlow chose a GPU, which CUDA libraries
 * are loaded, and whether the process holds GPU memory. Used by the test
 * reporter and by the benchmark, both of which run inside the process
 * being described.
 *
 * Plain CommonJS so that the reporter can load it through `--require`.
 */

const childProcess = require('node:child_process');
const fs = require('node:fs');

/** Libraries whose versions decide what was really tested. */
const LIBRARY_PATTERN = new RegExp(
    '/lib(tensorflow\\w*|cuda|cudart|cudnn\\w*|cublas\\w*|cufft|curand|' +
    'cusolver|cusparse|nvrtc\\w*|nvJitLink|nccl)\\.so[^/]*$');

/**
 * Lists the CUDA, cuDNN and TensorFlow libraries mapped into this process,
 * as real paths (symlinks resolved, so the file names carry the versions).
 * This is what was loaded, rather than what we hoped would be loaded.
 */
function loadedLibraries() {
  const paths = new Set();
  for (const line of fs.readFileSync('/proc/self/maps', 'utf8').split('\n')) {
    const file = line.slice(line.indexOf('/'));
    if (line.includes('/') && LIBRARY_PATTERN.test(file)) {
      paths.add(fs.realpathSync(file));
    }
  }
  return [...paths].sort();
}

/**
 * Returns this process's GPU memory use from nvidia-smi, or null if it has
 * no CUDA context. A process that really ran ops on the GPU has one.
 */
function gpuProcess() {
  const output = childProcess.execFileSync(
      'nvidia-smi',
      ['--query-compute-apps=pid,used_memory', '--format=csv,noheader,nounits'],
      {encoding: 'utf8'});
  for (const line of output.trim().split('\n')) {
    const [pid, memory] = line.split(',').map(field => field.trim());
    if (Number(pid) === process.pid) return {usedMemoryMiB: Number(memory)};
  }
  return null;
}

/**
 * Loads tfjs-core the way the code under test does: from the source folder,
 * which is the current directory. Resolving from this file instead would
 * find the unconverted package in fork/test/node_modules, a second copy with
 * its own (empty) backend registry.
 */
function requireTfjsCore() {
  return require(
      require.resolve('@tensorflow/tfjs-core', {paths: [process.cwd()]}));
}

/**
 * Gathers the facts. Each fact is gathered separately, and a failure is
 * recorded rather than thrown, so one missing tool (nvidia-smi on a machine
 * without a GPU) does not lose the others or the results they accompany.
 */
function describeTestProcess() {
  const facts = {
    tfVersion: null,
    gpuDevice: null,
    loadedLibraries: [],
    gpuProcess: null,
    errors: [],
  };
  const attempt = (what, gather) => {
    try {
      gather();
    } catch (error) {
      facts.errors.push(`${what}: ${error.message}`);
    }
  };
  attempt('tfjs-node binding', () => {
    const backend = requireTfjsCore().findBackend('tensorflow');
    if (!backend) throw new Error('the tensorflow backend is not registered');
    facts.tfVersion = backend.binding.TF_Version;
    facts.gpuDevice = backend.binding.isUsingGpuDevice();
  });
  attempt('loaded libraries', () => {
    facts.loadedLibraries = loadedLibraries();
  });
  attempt('nvidia-smi', () => {
    facts.gpuProcess = gpuProcess();
  });
  return facts;
}

module.exports = {describeTestProcess, requireTfjsCore};
