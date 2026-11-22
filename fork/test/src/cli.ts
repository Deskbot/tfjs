// SPDX-License-Identifier: Apache-2.0
//
// Command line of the test harness. See fork/test/README.md.

import {readFile} from 'node:fs/promises';
import {parseArgs} from 'node:util';

import {isPackageName} from './build.ts';
import {CUDA_SPEC_HELP} from './cuda.ts';
import {compareRuns, type RunResult, type StatusChange} from './results.ts';
import {runSuite, type Device} from './run.ts';
import {knownTensorFlowSpecs} from './tensorflow.ts';

const USAGE = `Usage:
  node fork/test/src/cli.ts run --label <name> --source <git revision>
      --package <tfjs-node|tfjs-node-gpu|bridge-for-tensorflow-to-node>
      --tensorflow <build>
      --cuda <source> --device <cpu|gpu> [--grep <regex>]
  node fork/test/src/cli.ts compare <before.json> <after.json>

TensorFlow builds: ${knownTensorFlowSpecs().join(', ')}, or package (the fork's own)
CUDA sources: ${CUDA_SPEC_HELP}`;

/** Handles `run`: one test run, then a short summary. */
async function runCommand(args: string[]): Promise<number> {
  const {values} = parseArgs({
    args,
    options: {
      label: {type: 'string'},
      source: {type: 'string'},
      package: {type: 'string'},
      tensorflow: {type: 'string'},
      cuda: {type: 'string'},
      device: {type: 'string'},
      grep: {type: 'string'},
    },
  });
  for (const name of ['label', 'source', 'package', 'tensorflow', 'cuda',
                      'device']) {
    if (values[name as keyof typeof values] === undefined) {
      throw new Error(`--${name} is required\n\n${USAGE}`);
    }
  }
  if (!isPackageName(values.package!)) {
    throw new Error(`--package must be tfjs-node or tfjs-node-gpu, not ` +
                    `"${values.package}"`);
  }
  if (values.device !== 'cpu' && values.device !== 'gpu') {
    throw new Error(`--device must be cpu or gpu, not "${values.device}"`);
  }

  const result = await runSuite({
    label: values.label!,
    source: values.source!,
    packageName: values.package,
    tensorflow: values.tensorflow!,
    cuda: values.cuda!,
    device: values.device as Device,
    grep: values.grep,
  });

  const facts = result.testProcess;
  console.log(`\n${result.label}: ${result.outcome}`);
  console.log(`  ${JSON.stringify(result.totals)}`);
  console.log(`  TensorFlow ${facts?.tfVersion}, GPU device: ` +
              `${facts?.gpuDevice}, GPU memory: ` +
              `${facts?.gpuProcess?.usedMemoryMiB ?? 'none'} MiB`);
  for (const error of facts?.errors ?? []) console.log(`  warning: ${error}`);

  // A GPU run that did not use the GPU would make every comparison
  // misleading, so say so loudly and fail.
  const usedGpu = facts?.gpuDevice === true && facts.gpuProcess !== null;
  if (values.device === 'gpu' && !usedGpu) {
    console.error('ERROR: this was meant to be a GPU run, but the GPU was ' +
                  'not used. Check the log for CUDA loading errors.');
    return 1;
  }
  if (values.device === 'cpu' && facts?.gpuProcess) {
    console.error('ERROR: this was meant to be a CPU run, but the process ' +
                  'used the GPU.');
    return 1;
  }
  return result.completed ? 0 : 1;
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
    case 'compare':
      return compareCommand(rest);
    default:
      console.error(USAGE);
      return 2;
  }
}

process.exitCode = await main();
