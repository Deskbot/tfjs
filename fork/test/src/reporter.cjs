// SPDX-License-Identifier: Apache-2.0
'use strict';

/**
 * Preloaded into the test process (`node --require`) by the harness.
 *
 * It adds a Jasmine reporter to upstream's test runner without editing
 * upstream's run_tests.ts, so the spec list and ignore list stay exactly as
 * upstream wrote them. It does this by wrapping Jasmine's `execute`, which
 * run_tests.ts calls once everything is configured.
 *
 * Events go to the file named by HARNESS_EVENTS, one JSON object per line,
 * appended synchronously as each spec finishes. A crash in native code
 * (which takes the whole process down) then still leaves a record of every
 * spec up to the crash.
 *
 * Plain CommonJS because it must load before anything else, through
 * `--require`, in the same module system as Jasmine.
 */

const childProcess = require('node:child_process');
const fs = require('node:fs');

const eventsPath = process.env.HARNESS_EVENTS;
if (!eventsPath) {
  throw new Error('HARNESS_EVENTS is not set. This module is loaded by the ' +
                  'test harness (fork/test), not run on its own.');
}
fs.writeFileSync(eventsPath, '');

/** Appends one event to the stream. */
function emit(event) {
  fs.appendFileSync(eventsPath, JSON.stringify(event) + '\n');
}

/** Keeps failure messages short enough to compare and read. */
function shorten(text) {
  const limit = 2000;
  return text.length <= limit ? text : text.slice(0, limit) + ' [...]';
}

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
 * Gathers facts about this process at the end of the run. Each fact is
 * gathered separately, and a failure is recorded rather than thrown, so one
 * missing tool (nvidia-smi on a machine without a GPU) does not lose the
 * others or the test results.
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
    // Resolve tfjs-core the way the tests do (from the source folder, the
    // current directory), to get the same instance; resolving from here
    // would find the unconverted package in fork/test/node_modules.
    const tfc = require(
        require.resolve('@tensorflow/tfjs-core', {paths: [process.cwd()]}));
    const backend = tfc.findBackend('tensorflow');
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

const reporter = {
  jasmineStarted() {
    emit({type: 'started'});
  },
  specDone(result) {
    const event = {
      type: 'spec',
      fullName: result.fullName,
      status: result.status,
      durationMs: typeof result.duration === 'number' ? result.duration : null,
    };
    if (result.failedExpectations.length > 0) {
      event.failure = shorten(
          result.failedExpectations.map(failure => failure.message)
              .join('\n'));
    }
    emit(event);
  },
  jasmineDone(result) {
    emit({
      type: 'done',
      overallStatus: result.overallStatus,
      testProcess: describeTestProcess(),
    });
  },
};

const Jasmine = require('jasmine');
const originalExecute = Jasmine.prototype.execute;
Jasmine.prototype.execute = function(...args) {
  this.env.addReporter(reporter);
  return originalExecute.apply(this, args);
};
