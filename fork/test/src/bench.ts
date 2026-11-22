// SPDX-License-Identifier: Apache-2.0
//
// One benchmark run, from commit to result file. The build is the same as
// a test run's (prepareTarget); only the process run against it differs.

import {existsSync} from 'node:fs';
import {readFile, rm, writeFile} from 'node:fs/promises';
import path from 'node:path';

import {harnessDir} from './paths.ts';
import {type TestProcessFacts} from './results.ts';
import {hostEnvironment, prepareTarget, spawnLogged, tsNodeRegister, withPortablePaths, type TargetOptions} from './run.ts';

/** The benchmark script, run inside the built package's source folder. */
const benchmarkScript = path.join(harnessDir, 'src', 'bench', 'benchmark.cjs');

/** Timings of one measurement, in milliseconds per iteration. */
export interface Timing {
  batchSize: number;
  warmUp: number;
  iterations: number;
  medianMs: number;
  minMs: number;
  maxMs: number;
  meanMs: number;
}

/** What benchmark.cjs writes. */
export interface BenchmarkOutput {
  plan: unknown;
  inference: Array<Timing & {
    /** What was passed to model.predict; null for its default (32). */
    predictBatchSize: number | null;
    positionsPerSecond: number;
  }>;
  training: Timing;
  check: {
    batchSize: number;
    tolerance: number;
    maxAbsDifference: {policy: number; value: number};
    passed: boolean;
  };
  testProcess: TestProcessFacts;
}

/** results/<label>.bench.json */
export interface BenchmarkResult extends BenchmarkOutput {
  schemaVersion: 1;
  kind: 'benchmark';
  label: string;
  startedAt: string;
  finishedAt: string;
  environment: Record<string, unknown>;
}

/**
 * Builds the target, runs the benchmark against it, and writes
 * results/<label>.bench.json and results/<label>.bench.log. Throws if the
 * benchmark process did not finish, because partial timings would mislead.
 */
export async function runBenchmark(options: TargetOptions):
    Promise<BenchmarkResult> {
  const target = await prepareTarget(options);
  const outputPath = path.join(target.runDir, 'benchmark.json');
  await rm(outputPath, {force: true});
  const logPath = `${target.resultStem}.bench.log`;
  const env = {...hostEnvironment(target, options.device),
               HARNESS_BENCH_OUTPUT: outputPath};
  const exit = await spawnLogged(
      ['--require', tsNodeRegister, benchmarkScript], target.sourceDir, env,
      logPath);
  if (!existsSync(outputPath)) {
    throw new Error(`The benchmark did not finish (${exit}); see ${logPath}`);
  }

  const output = JSON.parse(await readFile(outputPath, 'utf8')) as
      BenchmarkOutput;
  const result: BenchmarkResult = {
    schemaVersion: 1,
    kind: 'benchmark',
    label: options.label,
    startedAt: target.startedAt,
    finishedAt: new Date().toISOString(),
    environment: target.environment,
    ...output,
    testProcess: withPortablePaths(output.testProcess),
  };
  await writeFile(`${target.resultStem}.bench.json`,
                  JSON.stringify(result, null, 1) + '\n');
  return result;
}
