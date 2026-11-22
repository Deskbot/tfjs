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

/** What to build and where to run it: shared by test runs and benchmarks. */
export interface TargetOptions {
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
}

export interface RunOptions extends TargetOptions {
  /** Passed to upstream's runner: only specs whose names match run. */
  grep?: string;
}

/** A built package, ready to run on the host. */
export interface PreparedTarget {
  startedAt: string;
  commit: string;
  runDir: string;
  sourceDir: string;
  /** Where the result files go; the caller adds the extension. */
  resultStem: string;
  /** What `environment` in a result file records (paths made portable). */
  environment: Record<string, unknown>;
  cuda: CudaSetup;
}

/**
 * Throws unless the package, TensorFlow and CUDA options fit together. The
 * fork's package brings its own TensorFlow, so it takes `--tensorflow
 * package`, and only it can supply `--cuda package`.
 */
export function checkCombination(options: Pick<TargetOptions, 'packageName' | 'tensorflow' | 'cuda'>): void {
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
 * Exports the source, installs TensorFlow and CUDA, and builds the addon, in
 * an empty work folder. Throws if any step fails.
 */
export async function prepareTarget(options: TargetOptions):
    Promise<PreparedTarget> {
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

  return {
    startedAt,
    commit,
    runDir,
    sourceDir,
    resultStem: path.join(resultsDir, options.label),
    cuda,
    environment: {
      source: {revision: options.source, commit, package: options.packageName},
      tensorflow,
      cuda: {
        ...cuda,
        libraryDirs: cuda.libraryDirs.map(portablePath),
        toolkitRoot: cuda.toolkitRoot && portablePath(cuda.toolkitRoot),
      },
      device: options.device,
      napiVersion,
      host,
      cudaVisibleDevices: options.device === 'cpu' ?
          '-1' :
          process.env.CUDA_VISIBLE_DEVICES ?? null,
    },
  };
}

/**
 * Runs the suite and writes results/<label>.json and results/<label>.log.
 * Test failures are results, not errors: this only throws if the run could
 * not be set up or its output cannot be trusted.
 */
export async function runSuite(options: RunOptions): Promise<RunResult> {
  const target = await prepareTarget(options);
  const eventsPath = path.join(target.runDir, 'events.ndjson');
  const logPath = `${target.resultStem}.log`;
  const env = {...hostEnvironment(target, options.device),
               HARNESS_EVENTS: eventsPath};
  const args = ['--require', reporterPath, '--require', tsNodeRegister,
                path.join('src', 'run_tests.ts')];
  if (options.grep !== undefined) args.push('--grep', options.grep);
  const exit = await spawnLogged(args, target.sourceDir, env, logPath);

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
    startedAt: target.startedAt,
    finishedAt: new Date().toISOString(),
    environment: {...target.environment, grep: options.grep ?? null},
    completed: events.done !== null,
    outcome: events.done?.overallStatus ?? `crashed (${exit})`,
    totals: countByStatus(events.specs),
    testProcess: events.done ? withPortablePaths(events.done.testProcess) :
                               null,
    specs: events.specs,
  };
  await writeFile(`${target.resultStem}.json`,
                  JSON.stringify(result, null, 1) + '\n');
  return result;
}

/** Makes the test process's library paths portable (see portablePath). */
export function withPortablePaths(facts: TestProcessFacts): TestProcessFacts {
  return {...facts, loadedLibraries: facts.loadedLibraries.map(portablePath)};
}

/** ts-node's hook, preloaded so that the package's TypeScript loads. */
export const tsNodeRegister =
    path.join(harnessDir, 'node_modules', 'ts-node', 'register');

/**
 * The environment of a process that runs the built package on the host (so
 * that it can use the GPU): where to find CUDA, and ts-node's settings.
 *
 * Tests and benchmarks load the package's TypeScript sources through
 * ts-node, as upstream's own test command does (`ts-node --transpile-only
 * -P tsconfig.test.json src/run_tests.ts`). Upstream also passes
 * --skip-ignore, which makes ts-node compile node_modules too; it needed
 * that for the monorepo's linked packages, while ours are already in their
 * final form, so it is left out.
 */
export function hostEnvironment(target: PreparedTarget, device: Device):
    NodeJS.ProcessEnv {
  const {cuda, sourceDir} = target;
  const env: NodeJS.ProcessEnv = {
    ...process.env,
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
  if (device === 'cpu') env.CUDA_VISIBLE_DEVICES = '-1';
  return env;
}

/**
 * Runs Node with `args` in `cwd`. Output goes to the terminal and to the
 * log file. Resolves with a description of how the process ended.
 */
export function spawnLogged(args: string[], cwd: string,
                            env: NodeJS.ProcessEnv,
                            logPath: string): Promise<string> {
  const log = createWriteStream(logPath);
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args,
                        {cwd, env, stdio: ['ignore', 'pipe', 'pipe']});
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
