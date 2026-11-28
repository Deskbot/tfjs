// SPDX-License-Identifier: Apache-2.0
//
// Where the TensorFlow C library for a test run comes from.

import path from 'node:path';
import {mkdir, readFile} from 'node:fs/promises';

import {downloadVerified} from './download.ts';
import {cacheDir} from './paths.ts';
import {run} from './process.ts';
import {parseCudaSpec} from './cuda.ts';

/** A Google-built libtensorflow tarball. */
interface LibTensorFlowArchive {
  url: string;
  /**
   * Google publishes no digests for these files. These were taken from the
   * first download on 2026-11-22, after checking the MD5 Google's storage
   * reports for each file (the x-goog-hash header).
   */
  sha256: string;
}

/**
 * The TensorFlow builds the harness knows, keyed by the spec given on the
 * command line. Add entries here instead of accepting arbitrary URLs, so
 * every build used in a result can be identified exactly.
 */
const LIBTENSORFLOW_ARCHIVES: Record<string, LibTensorFlowArchive> = {
  'libtensorflow:cpu-2.9.1': {
    url: 'https://storage.googleapis.com/tensorflow/libtensorflow/' +
        'libtensorflow-cpu-linux-x86_64-2.9.1.tar.gz',
    sha256: '7f510d2546e3db5e10b1d119463689003d587842892ad3c95bca51cf82820173',
  },
  'libtensorflow:gpu-2.9.1': {
    url: 'https://storage.googleapis.com/tensorflow/libtensorflow/' +
        'libtensorflow-gpu-linux-x86_64-2.9.1.tar.gz',
    sha256: '20c46f761d5905f592c4eac0812e8e50d9cb439f9440a9391912cf4c02ed8be8',
  },
};

/** What a run records about its TensorFlow library. */
export interface TensorFlowSetup {
  spec: string;
  url: string;
  sha256: string;
}

/** The TensorFlow specs the harness accepts, for help and error messages. */
export function knownTensorFlowSpecs(): string[] {
  return Object.keys(LIBTENSORFLOW_ARCHIVES);
}

/**
 * Downloads (or reuses) the TensorFlow build named by `spec` and unpacks it
 * into `depsDir`, in the layout upstream's binding.gyp expects
 * (deps/lib/libtensorflow*.so and deps/include/).
 */
export async function installTensorFlow(
    spec: string, depsDir: string): Promise<TensorFlowSetup> {
  const archive = LIBTENSORFLOW_ARCHIVES[spec];
  if (archive === undefined) {
    throw new Error(`Unknown TensorFlow build "${spec}". Known builds: ` +
                    knownTensorFlowSpecs().join(', '));
  }
  const cached =
      path.join(cacheDir, 'tensorflow', path.posix.basename(archive.url));
  await downloadVerified(archive.url, cached, archive.sha256);
  await mkdir(depsDir, {recursive: true});
  run('tar', ['-xzf', cached, '-C', depsDir]);
  return {spec, url: archive.url, sha256: archive.sha256};
}

/**
 * Installs the fork's package's TensorFlow (and, for --cuda package, its
 * CUDA) by running the package's own scripts/deps.js in the exported copy,
 * so a run tests exactly what a user's install does. Downloads are shared
 * through the harness's cache. Any other CUDA source makes the package use
 * "system" CUDA, which the harness then provides.
 */
export async function installPackageDeps(
    packageDir: string, cudaSpec: string): Promise<TensorFlowSetup & {cudaWheels: string[]}> {
  const mode = parseCudaSpec(cudaSpec).kind === 'package' ? 'download' : 'system';
  run(process.execPath, [path.join(packageDir, 'scripts', 'deps.js')], {
    env: {...process.env, TFJS_NODE_GPU_CONTINUED_CACHE: path.join(cacheDir, 'wheels'),
          TFJS_NODE_GPU_CONTINUED_CUDA: mode},
  });
  const lock = JSON.parse(
      await readFile(path.join(packageDir, 'scripts', 'deps-lock.json'), 'utf8'));
  return {
    spec: 'package',
    url: lock.tensorflow.url,
    sha256: lock.tensorflow.sha256,
    cudaWheels: mode === 'download' ?
        lock.cuda.map((wheel: {name: string, version: string}) =>
                          `${wheel.name} ${wheel.version}`) :
        [],
  };
}
