// SPDX-License-Identifier: Apache-2.0
//
// The result file of a test run, how it is assembled from the reporter's
// event stream, and how two runs are compared.

/** Jasmine's spec outcomes. 'excluded' means upstream's ignore list or
 * --grep filtered the spec out. */
export type SpecStatus = 'passed' | 'failed' | 'pending' | 'excluded';
const SPEC_STATUSES: readonly string[] =
    ['passed', 'failed', 'pending', 'excluded'];

export interface SpecResult {
  /**
   * Jasmine's full name, made unique: tfjs-core has a few specs with
   * identical names, so the second and later get " [#2]", " [#3]" and so on,
   * in the order they ran.
   */
  name: string;
  status: SpecStatus;
  durationMs: number | null;
  /** The failed expectations' messages, shortened. */
  failure?: string;
}

/** Facts the reporter gathers inside the test process at the end. */
export interface TestProcessFacts {
  tfVersion: string | null;
  /** The tfjs-node binding's own view: did TensorFlow find a GPU device? */
  gpuDevice: boolean | null;
  /** CUDA, cuDNN and TensorFlow libraries actually mapped into the process. */
  loadedLibraries: string[];
  /** This process's entry in nvidia-smi's compute apps, if it had one. */
  gpuProcess: {usedMemoryMiB: number} | null;
  /** Problems met while gathering the facts above. */
  errors: string[];
}

export interface RunResult {
  schemaVersion: 1;
  label: string;
  startedAt: string;
  finishedAt: string;
  /** Everything that identifies what was tested, and on what. */
  environment: Record<string, unknown>;
  /** False if the test process ended before Jasmine finished. */
  completed: boolean;
  /** Jasmine's overall status, or how the process ended if it crashed. */
  outcome: string;
  totals: Record<SpecStatus, number>;
  testProcess: TestProcessFacts | null;
  specs: SpecResult[];
}

/** What the reporter's event stream holds once parsed. */
export interface ParsedEvents {
  started: boolean;
  specs: SpecResult[];
  done: {overallStatus: string, testProcess: TestProcessFacts} | null;
}

/**
 * Parses the reporter's event stream (one JSON object per line).
 *
 * The stream is written as the tests run, so after a crash it ends early,
 * possibly part-way through a line. A partial last line is dropped; any other
 * malformed line is an error, because it means the stream is not what the
 * reporter writes.
 */
export function parseEvents(text: string): ParsedEvents {
  const lines = text.split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  const parsed: ParsedEvents = {started: false, specs: [], done: null};
  const seen = new Map<string, number>();

  lines.forEach((line, index) => {
    let event;
    try {
      event = JSON.parse(line);
    } catch (error) {
      if (index === lines.length - 1) return;  // cut off by a crash
      throw new Error(`Event line ${index + 1} is not JSON: ${line}`);
    }
    switch (event.type) {
      case 'started':
        parsed.started = true;
        break;
      case 'spec': {
        if (!SPEC_STATUSES.includes(event.status)) {
          throw new Error(`Spec "${event.fullName}" has unknown status ` +
                          `"${event.status}"`);
        }
        const count = (seen.get(event.fullName) ?? 0) + 1;
        seen.set(event.fullName, count);
        const spec: SpecResult = {
          name: count === 1 ? event.fullName : `${event.fullName} [#${count}]`,
          status: event.status,
          durationMs: event.durationMs,
        };
        if (event.failure !== undefined) spec.failure = event.failure;
        parsed.specs.push(spec);
        break;
      }
      case 'done':
        parsed.done = {
          overallStatus: event.overallStatus,
          testProcess: event.testProcess,
        };
        break;
      default:
        throw new Error(`Event line ${index + 1} has unknown type ` +
                        `"${event.type}"`);
    }
  });
  return parsed;
}

/** Counts specs by status. */
export function countByStatus(specs: SpecResult[]): Record<SpecStatus, number> {
  const totals = {passed: 0, failed: 0, pending: 0, excluded: 0};
  for (const spec of specs) totals[spec.status]++;
  return totals;
}

/** A spec whose status differs between two runs. */
export interface StatusChange {
  name: string;
  before: SpecStatus;
  after: SpecStatus;
  /** The failure message from whichever run failed. */
  failure?: string;
}

export interface Comparison {
  /** Passed before, failed after: the changes that matter most. */
  newlyFailing: StatusChange[];
  /** Failed before, passed after. */
  newlyPassing: StatusChange[];
  /** Any other status change, such as a spec that became excluded. */
  otherChanges: StatusChange[];
  /** Specs in only one run (tests added, removed or renamed). */
  onlyBefore: string[];
  onlyAfter: string[];
}

/** Compares the specs of two runs by name. */
export function compareRuns(before: SpecResult[],
                            after: SpecResult[]): Comparison {
  const afterByName = new Map(after.map(spec => [spec.name, spec]));
  const beforeNames = new Set(before.map(spec => spec.name));
  const comparison: Comparison = {
    newlyFailing: [],
    newlyPassing: [],
    otherChanges: [],
    onlyBefore: [],
    onlyAfter: after.filter(spec => !beforeNames.has(spec.name))
                   .map(spec => spec.name),
  };

  for (const old of before) {
    const now = afterByName.get(old.name);
    if (now === undefined) {
      comparison.onlyBefore.push(old.name);
      continue;
    }
    if (now.status === old.status) continue;
    const change: StatusChange =
        {name: old.name, before: old.status, after: now.status};
    const failure = now.failure ?? old.failure;
    if (failure !== undefined) change.failure = failure;
    if (old.status === 'passed' && now.status === 'failed') {
      comparison.newlyFailing.push(change);
    } else if (old.status === 'failed' && now.status === 'passed') {
      comparison.newlyPassing.push(change);
    } else {
      comparison.otherChanges.push(change);
    }
  }
  return comparison;
}
