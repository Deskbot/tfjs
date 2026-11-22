// SPDX-License-Identifier: Apache-2.0
//
// Command line of the test harness. See fork/test/README.md.

import {readFile} from 'node:fs/promises';
import {parseArgs} from 'node:util';

import {runBenchmark} from './bench.ts';
import {isPackageName} from './build.ts';
import {CUDA_SPEC_HELP} from './cuda.ts';
import {compareRuns, type RunResult, type StatusChange, type TestProcessFacts} from './results.ts';
import {runSuite, type Device, type TargetOptions} from './run.ts';
import {knownTensorFlowSpecs} from './tensorflow.ts';

const USAGE = `Usage:
  node fork/test/src/cli.ts run --label <name> --source <git revision>
      --package <tfjs-node|tfjs-node-gpu|bridge-for-tensorflow-to-node>
      --tensorflow <build>
      --cuda <source> --device <cpu|gpu> [--grep <regex>]
  node fork/test/src/cli.ts bench (the same options as run, without --grep)
  node fork/test/src/cli.ts compare <before.json> <after.json>

TensorFlow builds: ${knownTensorFlowSpecs().join(', ')}, or package (the fork's own)
CUDA sources: ${CUDA_SPEC_HELP}`;

/** Options that say what to build and run, shared by run and bench. */
const TARGET_OPTIONS = {
  label: {type: 'string'},
  source: {type: 'string'},
  package: {type: 'string'},
  tensorflow: {type: 'string'},
  cuda: {type: 'string'},
  device: {type: 'string'},
} as const;

/** Checks the parsed target options and gives them their types. */
function targetOptions(values: Record<string, string | undefined>):
    TargetOptions {
  for (const name of Object.keys(TARGET_OPTIONS)) {
    if (values[name] === undefined) {
      throw new Error(`--${name} is required\n\n${USAGE}`);
    }
  }
  if (!isPackageName(values.package!)) {
    throw new Error(`--package must be tfjs-node, tfjs-node-gpu or ` +
                    `bridge-for-tensorflow-to-node, not "${values.package}"`);
  }
  if (values.device !== 'cpu' && values.device !== 'gpu') {
    throw new Error(`--device must be cpu or gpu, not "${values.device}"`);
  }
  return {
    label: values.label!,
    source: values.source!,
    packageName: values.package,
    tensorflow: values.tensorflow!,
    cuda: values.cuda!,
    device: values.device as Device,
  };
}

/**
 * Prints what the process ran on, and returns false if it did not run on
 * the device it was meant to. A GPU run that did not use the GPU would make
 * every comparison misleading, so it must fail loudly.
 */
function reportDevice(device: Device, facts: TestProcessFacts | null):
    boolean {
  console.log(`  TensorFlow ${facts?.tfVersion}, GPU device: ` +
              `${facts?.gpuDevice}, GPU memory: ` +
              `${facts?.gpuProcess?.usedMemoryMiB ?? 'none'} MiB`);
  for (const error of facts?.errors ?? []) console.log(`  warning: ${error}`);

  const usedGpu = facts?.gpuDevice === true && facts.gpuProcess !== null;
  if (device === 'gpu' && !usedGpu) {
    console.error('ERROR: this was meant to be a GPU run, but the GPU was ' +
                  'not used. Check the log for CUDA loading errors.');
    return false;
  }
  if (device === 'cpu' && facts?.gpuProcess) {
    console.error('ERROR: this was meant to be a CPU run, but the process ' +
                  'used the GPU.');
    return false;
  }
  return true;
}

/** Handles `run`: one test run, then a short summary. */
async function runCommand(args: string[]): Promise<number> {
  const {values} = parseArgs(
      {args, options: {...TARGET_OPTIONS, grep: {type: 'string'}}});
  const options = targetOptions(values);
  const result = await runSuite({...options, grep: values.grep});

  console.log(`\n${result.label}: ${result.outcome}`);
  console.log(`  ${JSON.stringify(result.totals)}`);
  const onDevice = reportDevice(options.device, result.testProcess);
  return result.completed && onDevice ? 0 : 1;
}

/** Handles `bench`: one benchmark run, then a short summary. */
async function benchCommand(args: string[]): Promise<number> {
  const {values} = parseArgs({args, options: TARGET_OPTIONS});
  const options = targetOptions(values);
  const result = await runBenchmark(options);

  console.log(`\n${result.label}:`);
  for (const timing of result.inference) {
    console.log(`  inference, batch ${timing.batchSize}, predict ` +
                `batchSize ${timing.predictBatchSize ?? 'default'}: ` +
                `${timing.positionsPerSecond} positions/s`);
  }
  console.log(`  training, batch ${result.training.batchSize}: ` +
              `${result.training.medianMs} ms per step (median)`);
  console.log(`  largest difference from the JS CPU backend: ` +
              `${JSON.stringify(result.check.maxAbsDifference)}`);
  const onDevice = reportDevice(options.device, result.testProcess);
  if (!result.check.passed) {
    console.error(`ERROR: the outputs differ from the JS CPU backend by ` +
                  `more than ${result.check.tolerance}.`);
  }
  return result.check.passed && onDevice ? 0 : 1;
}

/** Prints one list of changes, with the first line of each failure. */
function printChanges(title: string, changes: StatusChange[]): void {
  console.log(`\n${title} (${changes.length})`);
  for (const change of changes) {
    console.log(`  ${change.name}  [${change.before} -> ${change.after}]`);
    if (change.failure) console.log(`      ${change.failure.split('\n')[0]}`);
  }
}

/** Handles `compare`: exits 1 if any spec newly fails. */
async function compareCommand(args: string[]): Promise<number> {
  if (args.length !== 2) throw new Error(USAGE);
  const [before, after] = await Promise.all(
      args.map(async file =>
                   JSON.parse(await readFile(file, 'utf8')) as RunResult));
  for (const result of [before, after]) {
    if (result.schemaVersion !== 1) {
      throw new Error(`${result.label}: unknown schema version ` +
                      `${result.schemaVersion}`);
    }
  }

  const describe = (result: RunResult) => {
    const env = result.environment as any;
    return `${result.label}: ${env.source.commit.slice(0, 10)}, ` +
        `${env.source.package ?? 'tfjs-node'}, ${env.tensorflow.spec}, CUDA ${env.cuda.spec}, ${env.device}, ` +
        `${result.outcome}, ${JSON.stringify(result.totals)}`;
  };
  console.log(`before  ${describe(before)}`);
  console.log(`after   ${describe(after)}`);

  const comparison = compareRuns(before.specs, after.specs);
  printChanges('Newly failing', comparison.newlyFailing);
  printChanges('Newly passing', comparison.newlyPassing);
  printChanges('Other status changes', comparison.otherChanges);
  console.log(`\nOnly in before (${comparison.onlyBefore.length})`);
  for (const name of comparison.onlyBefore) console.log(`  ${name}`);
  console.log(`\nOnly in after (${comparison.onlyAfter.length})`);
  for (const name of comparison.onlyAfter) console.log(`  ${name}`);
  return comparison.newlyFailing.length > 0 ? 1 : 0;
}

async function main(): Promise<number> {
  const [command, ...rest] = process.argv.slice(2);
  switch (command) {
    case 'run':
      return runCommand(rest);
    case 'bench':
      return benchCommand(rest);
    case 'compare':
      return compareCommand(rest);
    default:
      console.error(USAGE);
      return 2;
  }
}

process.exitCode = await main();
