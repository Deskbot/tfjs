// SPDX-License-Identifier: Apache-2.0

import assert from 'node:assert/strict';
import {test} from 'node:test';

import {chooseNapiVersion, isPackageName} from './build.ts';

test('chooseNapiVersion_nodeNewerThanList_picksHighestListed', () => {
  assert.equal(chooseNapiVersion([3, 4, 5, 6, 7, 8, 9], 10), 9);
});

test('chooseNapiVersion_nodeOlderThanSome_picksHighestSupported', () => {
  assert.equal(chooseNapiVersion([3, 8, 9], 8), 8);
});

test('chooseNapiVersion_noneSupported_throws', () => {
  assert.throws(() => chooseNapiVersion([9], 8), /None of the N-API versions/);
});

test('isPackageName_upstreamPackages_accepted', () => {
  assert.equal(isPackageName('tfjs-node'), true);
  assert.equal(isPackageName('tfjs-node-gpu'), true);
});

test('isPackageName_otherName_rejected', () => {
  assert.equal(isPackageName('@tensorflow/tfjs-node-gpu'), false);
});
