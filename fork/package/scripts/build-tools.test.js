// SPDX-License-Identifier: Apache-2.0
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {test} = require('node:test');

const {checkBuildTools, missingBuildTools} = require('./build-tools.js');

/** Makes a folder of empty executables (or plain files) to act as PATH. */
function binWith(executables, plainFiles = []) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bin-'));
  for (const name of executables) {
    fs.writeFileSync(path.join(dir, name), '', {mode: 0o755});
  }
  for (const name of plainFiles) {
    fs.writeFileSync(path.join(dir, name), '', {mode: 0o644});
  }
  return dir;
}

test('missingBuildTools_allPresent_returnsNothing', () => {
  const env = {PATH: binWith(['python3', 'g++', 'make'])};
  assert.deepEqual(missingBuildTools(env), []);
});

test('missingBuildTools_noMake_namesMake', () => {
  const env = {PATH: binWith(['python3', 'g++'])};
  assert.deepEqual(missingBuildTools(env).map(m => m.command), ['make']);
});

test('missingBuildTools_notExecutable_countsAsMissing', () => {
  // Given a "make" that exists but cannot be run, the build would still fail.
  const env = {PATH: binWith(['python3', 'g++'], ['make'])};
  assert.deepEqual(missingBuildTools(env).map(m => m.command), ['make']);
});

test('missingBuildTools_cxxWithFlags_checksProgramOnly', () => {
  const bin = binWith(['python3', 'clang++', 'make']);
  const env = {PATH: bin, CXX: 'clang++ -fno-lto'};
  assert.deepEqual(missingBuildTools(env), []);
});

test('missingBuildTools_pythonSetByPath_checksThatFile', () => {
  const bin = binWith(['g++', 'make']);
  const python = path.join(binWith(['python3.12']), 'python3.12');
  assert.deepEqual(missingBuildTools({PATH: bin, PYTHON: python}), []);
});

test('checkBuildTools_missingTools_throwsWithInstallHint', () => {
  assert.throws(() => checkBuildTools({PATH: binWith([])}),
                /Python 3 \(python3\), a C\+\+ compiler \(g\+\+\), make \(make\).*apt install build-essential/s);
});
