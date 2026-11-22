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

const fs = require('node:fs');

const {describeTestProcess} = require('./process_facts.cjs');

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
