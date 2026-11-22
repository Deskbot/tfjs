// SPDX-License-Identifier: Apache-2.0
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {test} = require('node:test');

const {linkArguments} = require('./gyp-cuda-links.js');

/** Makes a deps/ folder holding the given files under nvidia/cusolver/lib/. */
function depsWith(files) {
  const deps = fs.mkdtempSync(path.join(os.tmpdir(), 'deps-'));
  const lib = path.join(deps, 'nvidia', 'cusolver', 'lib');
  fs.mkdirSync(lib, {recursive: true});
  for (const file of files) fs.writeFileSync(path.join(lib, file), '');
  return deps;
}

test('linkArguments_cusolverInstalled_linksItWithRpath', () => {
  const deps = depsWith(['libcusolver.so.11', 'libcusolverMg.so.11']);

  const args = linkArguments(deps);

  assert.ok(args.includes('-l:libcusolver.so.11'));
  assert.ok(args.includes('-Wl,-rpath,\\$$ORIGIN/../../deps/nvidia/cusolver/lib'));
  // --no-as-needed must come before the library, or the linker drops it.
  assert.ok(args.indexOf('-Wl,--no-as-needed') < args.indexOf('-l:libcusolver.so.11'));
});

test('linkArguments_systemCuda_returnsNothing', () => {
  // Given BRIDGE_TF_CUDA=system, deps/ has no nvidia/ folder at all.
  const deps = fs.mkdtempSync(path.join(os.tmpdir(), 'deps-'));

  assert.deepEqual(linkArguments(deps), []);
});

test('linkArguments_folderWithoutLibrary_throws', () => {
  assert.throws(() => linkArguments(depsWith(['README'])), /found none/);
});
