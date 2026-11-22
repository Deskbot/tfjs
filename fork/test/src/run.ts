// SPDX-License-Identifier: Apache-2.0
//
// One test run, from commit to result file.

import {spawn} from 'node:child_process';
import {createWriteStream, existsSync} from 'node:fs';
import {mkdir, readFile, rm, writeFile} from 'node:fs/promises';
import path from 'node:path';

import {buildAddon, exportSource, FORK_PACKAGE, resolveCommit, type PackageName} from './build.ts';
import {parseCudaSpec} from './cuda.ts';
import {prepareCuda, type CudaSetup} from './cuda.ts';
import {describeHost} from './environment.ts';
import {harnessDir, portablePath, reporterPath, resultsDir, workRoot} from './paths.ts';
import {countByStatus, parseEvents, type RunResult, type TestProcessFacts} from './results.ts';
import {installPackageDeps, installTensorFlow} from './tensorflow.ts';
import {prepareTfjsPackages} from './tfjs_packages.ts';

export type Device = 'cpu' | 'gpu';

export interface RunOptions {
  /** Names the result file and work folder. */
  label: string;
  /** A git revision of this repository. */
  source: string;
  /** Which upstream package to assemble from that revision. */
  packageName: PackageName;
  /** A TensorFlow spec, see tensorflow.ts. */
  tensorflow: string;
  /** A CUDA spec, see cuda.ts. */
  cuda: string;
  device: Device;
  /** Passed to upstream's runner: only specs whose names match run. */
  grep?: string;
}

/**
 * Throws unless the package, TensorFlow and CUDA options fit together. The
 * fork's package brings its own TensorFlow, so it takes `--tensorflow
 * package`, and only it can supply `--cuda package`.
 */
export function checkCombination(options: Pick<RunOptions, 'packageName' | 'tensorflow' | 'cuda'>): void {
  const isFork = options.packageName === FORK_PACKAGE;
  if (isFork !== (options.tensorflow === 'package')) {
    throw new Error(isFork ?
        `${FORK_PACKAGE} installs its own TensorFlow: use --tensorflow package` :
        `--tensorflow package is only for ${FORK_PACKAGE}`);
  }
  if (!isFork && parseCudaSpec(options.cuda).kind === 'package') {
    throw new Error(`--cuda package is only for ${FORK_PACKAGE}`);
  }
}

/** Throws unless a label is safe to use in file names. */
export function validateLabel(label: string): void {
  if (!/^[A-Za-z0-9._-]+$/.test(label)) {
    throw new Error(`Label "${label}" may only contain letters, digits, ` +
                    `".", "_" and "-"`);
  }
}

/**
 * Runs the suite and writes results/<label>.json and results/<label>.log.
 * Test failures are results, not errors: this only throws if the run could
 * not be set up or its output cannot be trusted.
 */
export async function runSuite(options: RunOptions): Promise<RunResult> {
  validateLabel(options.label);
  checkCombination(options);
  const startedAt = new Date().toISOString();
  const commit = resolveCommit(options.source);
  const host = describeHost();
  if (options.device === 'gpu' && host.gpus === null) {
    throw new Error(`A GPU run needs nvidia-smi to work: ${host.gpuError}`);
  }

  // Start each run from an empty folder so nothing from an earlier build
  // can leak into this one.
  const runDir = path.join(workRoot, options.label);
  await rm(runDir, {recursive: true, force: true});
  await mkdir(runDir, {recursive: true});
  await mkdir(resultsDir, {recursive: true});

  const sourceDir = exportSource(commit, runDir, options.packageName);
  const tensorflow = options.packageName === FORK_PACKAGE ?
      await installPackageDeps(sourceDir, options.cuda) :
      await installTensorFlow(options.tensorflow, path.join(sourceDir, 'deps'));
  const cuda = await prepareCuda(options.cuda);
  await prepareTfjsPackages();
  const napiVersion = await buildAddon(sourceDir);

  const eventsPath = path.join(runDir, 'events.ndjson');
  const logPath = path.join(resultsDir, `${options.label}.log`);
  const exit = await runTests(sourceDir, eventsPath, logPath, options, cuda);

  if (!existsSync(eventsPath)) {
    throw new Error(`The test process wrote no events (${exit}); see ` +
                    `${logPath}`);
  }
  const events = parseEvents(await readFile(eventsPath, 'utf8'));
  if (!events.started) {
    throw new Error(`The reporter never saw Jasmine start (${exit}), so the ` +
                    `results cannot be trusted; see ${logPath}`);
  }

  const result: RunResult = {
    schemaVersion: 1,
    label: options.label,
    startedAt,
    finishedAt: new Date().toISOString(),
    environment: {
      source: {revision: options.source, commit, package: options.packageName},
      tensorflow,
      cuda: {
        ...cuda,
        libraryDirs: cuda.libraryDirs.map(portablePath),
        toolkitRoot: cuda.toolkitRoot && portablePath(cuda.toolkitRoot),
      },
      device: options.device,
      grep: options.grep ?? null,
      napiVersion,
      host,
      cudaVisibleDevices: options.device === 'cpu' ?
          '-1' :
          process.env.CUDA_VISIBLE_DEVICES ?? null,
    },
    completed: events.done !== null,
    outcome: events.done?.overallStatus ?? `crashed (${exit})`,
    totals: countByStatus(events.specs),
    testProcess: events.done ? withPortablePaths(events.done.testProcess) :
                               null,
    specs: events.specs,
  };
  await writeFile(path.join(resultsDir, `${options.label}.json`),
                  JSON.stringify(result, null, 1) + '\n');
  return result;
}

/** Makes the test process's library paths portable (see portablePath). */
function withPortablePaths(facts: TestProcessFacts): TestProcessFacts {
  return {...facts, loadedLibraries: facts.loadedLibraries.map(portablePath)};
}

/**
 * Runs upstream's test runner on the host (so it can use the GPU), with the
 * reporter preloaded. Output goes to the terminal and to the log file.
 * Resolves with a description of how the process ended.
 *
 * This is upstream's own test command (`ts-node --transpile-only -P
 * tsconfig.test.json src/run_tests.ts`), because run_tests.ts loads the
 * specs as src/**\/*_test.ts. Upstream also passes --skip-ignore, which
 * makes ts-node compile node_modules too; it needed that for the monorepo's
 * linked packages, while ours are already in their final form, so it is
 * left out.
 */
function runTests(sourceDir: string, eventsPath: string, logPath: string,
                  options: RunOptions, cuda: CudaSetup): Promise<string> {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    HARNESS_EVENTS: eventsPath,
    TS_NODE_PROJECT: path.join(sourceDir, 'tsconfig.test.json'),
    TS_NODE_TRANSPILE_ONLY: 'true',
  };
  if (cuda.libraryDirs.length > 0) {
    env.LD_LIBRARY_PATH = [...cuda.libraryDirs, process.env.LD_LIBRARY_PATH]
                              .filter(Boolean).join(':');
  }
  if (cuda.toolkitRoot !== null) {
    env.PATH = [path.join(cuda.toolkitRoot, 'bin'), process.env.PATH]
                   .filter(Boolean).join(':');
    env.XLA_FLAGS = [process.env.XLA_FLAGS,
                     `--xla_gpu_cuda_data_dir=${cuda.toolkitRoot}`]
                        .filter(Boolean).join(' ');
  }
  // Hiding the GPU is how a GPU build of TensorFlow is made to run on the CPU.
  if (options.device === 'cpu') env.CUDA_VISIBLE_DEVICES = '-1';

  const tsNode = path.join(harnessDir, 'node_modules', 'ts-node', 'register');
  const args = ['--require', reporterPath, '--require', tsNode,
                path.join('src', 'run_tests.ts')];
  if (options.grep !== undefined) args.push('--grep', options.grep);

  const log = createWriteStream(logPath);
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args,
                        {cwd: sourceDir, env, stdio: ['ignore', 'pipe', 'pipe']});
    child.stdout.on('data', chunk => {
      process.stdout.write(chunk);
      log.write(chunk);
    });
    child.stderr.on('data', chunk => {
      process.stderr.write(chunk);
      log.write(chunk);
    });
    child.on('error', reject);
    child.on('close', (code, signal) => {
      log.end();
      resolve(signal ? `signal ${signal}` : `exit code ${code}`);
    });
  });
}
