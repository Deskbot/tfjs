// SPDX-License-Identifier: Apache-2.0

import assert from 'node:assert/strict';
import {test} from 'node:test';

import {compareRuns, countByStatus, parseEvents, type SpecResult} from './results.ts';

/** Builds a reporter event stream from event objects. */
function stream(...events: object[]): string {
  return events.map(event => JSON.stringify(event) + '\n').join('');
}

const spec = (fullName: string, status: string, extra: object = {}) =>
    ({type: 'spec', fullName, status, durationMs: 1, ...extra});

test('parseEvents_completeRun_returnsSpecsAndDone', () => {
  const parsed = parseEvents(stream(
      {type: 'started'}, spec('a', 'passed'),
      spec('b', 'failed', {failure: 'boom'}),
      {type: 'done', overallStatus: 'failed', testProcess: {tfVersion: '2.9.1'}}));

  assert.equal(parsed.started, true);
  assert.deepEqual(parsed.specs, [
    {name: 'a', status: 'passed', durationMs: 1},
    {name: 'b', status: 'failed', durationMs: 1, failure: 'boom'},
  ]);
  assert.equal(parsed.done?.overallStatus, 'failed');
});

test('parseEvents_duplicateNames_numbersLaterOccurrences', () => {
  // Given tfjs-core's few specs that share a full name, when parsed, then
  // each gets a distinct name so that runs can be compared spec by spec.
  const parsed = parseEvents(stream(
      {type: 'started'}, spec('same', 'passed'), spec('same', 'failed'),
      spec('same', 'passed')));

  assert.deepEqual(parsed.specs.map(s => s.name),
                   ['same', 'same [#2]', 'same [#3]']);
});

test('parseEvents_crashMidLine_dropsPartialLastLine', () => {
  // Given a test process killed while writing an event, the specs before
  // it are kept and the run counts as not finished.
  const text = stream({type: 'started'}, spec('a', 'passed')) +
      '{"type":"spec","fullNa';

  const parsed = parseEvents(text);

  assert.deepEqual(parsed.specs.map(s => s.name), ['a']);
  assert.equal(parsed.done, null);
});

test('parseEvents_malformedLineBeforeEnd_throws', () => {
  const text = '{"type":"started"}\nnot json\n' + stream(spec('a', 'passed'));

  assert.throws(() => parseEvents(text), /line 2 is not JSON/);
});

test('parseEvents_unknownStatus_throws', () => {
  assert.throws(() => parseEvents(stream(spec('a', 'flaky'))),
                /unknown status "flaky"/);
});

test('parseEvents_unknownEventType_throws', () => {
  assert.throws(() => parseEvents(stream({type: 'surprise'})),
                /unknown type "surprise"/);
});

test('countByStatus_mixedSpecs_countsEachStatus', () => {
  const specs: SpecResult[] = [
    {name: 'a', status: 'passed', durationMs: 1},
    {name: 'b', status: 'passed', durationMs: 1},
    {name: 'c', status: 'excluded', durationMs: null},
  ];

  assert.deepEqual(countByStatus(specs),
                   {passed: 2, failed: 0, pending: 0, excluded: 1});
});

test('compareRuns_statusChanges_sortsThemByKind', () => {
  const before: SpecResult[] = [
    {name: 'breaks', status: 'passed', durationMs: 1},
    {name: 'fixed', status: 'failed', durationMs: 1, failure: 'old error'},
    {name: 'ignored', status: 'passed', durationMs: 1},
    {name: 'same', status: 'passed', durationMs: 1},
    {name: 'removed', status: 'passed', durationMs: 1},
  ];
  const after: SpecResult[] = [
    {name: 'breaks', status: 'failed', durationMs: 1, failure: 'new error'},
    {name: 'fixed', status: 'passed', durationMs: 1},
    {name: 'ignored', status: 'excluded', durationMs: null},
    {name: 'same', status: 'passed', durationMs: 2},
    {name: 'added', status: 'passed', durationMs: 1},
  ];

  const comparison = compareRuns(before, after);

  assert.deepEqual(comparison.newlyFailing, [
    {name: 'breaks', before: 'passed', after: 'failed', failure: 'new error'},
  ]);
  // The failure shown for a fixed spec is the one it used to have.
  assert.deepEqual(comparison.newlyPassing, [
    {name: 'fixed', before: 'failed', after: 'passed', failure: 'old error'},
  ]);
  assert.deepEqual(comparison.otherChanges, [
    {name: 'ignored', before: 'passed', after: 'excluded'},
  ]);
  assert.deepEqual(comparison.onlyBefore, ['removed']);
  assert.deepEqual(comparison.onlyAfter, ['added']);
});
