// SPDX-License-Identifier: Apache-2.0
//
// Where the CUDA and cuDNN libraries for a test run come from. Being able
// to swap these while keeping everything else fixed is what lets us test
// one build against several CUDA versions.

import {existsSync, readdirSync} from 'node:fs';
import {mkdir, readFile, rename, rm, writeFile} from 'node:fs/promises';
import path from 'node:path';

import {cacheDir} from './paths.ts';
import {capture, run} from './process.ts';

/** A parsed --cuda option. */
export type CudaSpec =
    | {kind: 'none'}
    | {kind: 'package'}
    | {kind: 'system'}
    | {kind: 'dir', path: string}
    | {kind: 'image', image: string};

/** What a run needs to use, and records about, its CUDA libraries. */
export interface CudaSetup {
  spec: string;
  /** Folders to put on LD_LIBRARY_PATH for the test process. */
  libraryDirs: string[];
  /**
   * A folder laid out like a CUDA toolkit install (bin/ptxas,
   * nvvm/libdevice), or null to leave TensorFlow to its own search.
   * TensorFlow needs both to compile some GPU kernels when they are first
   * used, such as float `mod`. It finds `ptxas` on PATH, but looks for
   * libdevice only in fixed places (/usr/local/cuda, /usr/local/cuda-<ver>)
   * unless XLA_FLAGS=--xla_gpu_cuda_data_dir names the folder.
   */
  toolkitRoot: string | null;
  /** Provider-specific facts worth keeping with the results. */
  details: Record<string, unknown>;
}

export const CUDA_SPEC_HELP =
    'none | package | system | dir:<folder of CUDA libraries> | ' +
    'image:<docker image>';

/** Parses a --cuda option, throwing on anything it does not recognise. */
export function parseCudaSpec(spec: string): CudaSpec {
  if (spec === 'none') return {kind: 'none'};
  if (spec === 'package') return {kind: 'package'};
  if (spec === 'system') return {kind: 'system'};
  const colon = spec.indexOf(':');
  const kind = colon === -1 ? '' : spec.slice(0, colon);
  const value = colon === -1 ? '' : spec.slice(colon + 1);
  if (kind === 'dir' && value !== '') return {kind: 'dir', path: value};
  if (kind === 'image' && value !== '') return {kind: 'image', image: value};
  throw new Error(`Unrecognised --cuda "${spec}". Expected ${CUDA_SPEC_HELP}`);
}

/** Makes a Docker image reference safe to use as a folder name. */
export function imageCacheName(image: string): string {
  return image.replace(/[^A-Za-z0-9._-]/g, '_');
}

/** Prepares the CUDA libraries named by `spec` for a test run. */
export async function prepareCuda(spec: string): Promise<CudaSetup> {
  const parsed = parseCudaSpec(spec);
  switch (parsed.kind) {
    case 'none':
      return {spec, libraryDirs: [], toolkitRoot: null, details: {}};
    case 'package':
      // The fork's package installs its pinned CUDA wheels itself (see
      // installPackageDeps), next to TensorFlow, where TensorFlow finds them
      // with no help. Setting nothing here means the run tests exactly what
      // a user's install does.
      return {spec, libraryDirs: [], toolkitRoot: null, details: {}};
    case 'system':
      // Nothing to set up: the dynamic loader and PATH find whatever the
      // machine has installed. Record what that is, so results can be told
      // apart.
      return {
        spec,
        libraryDirs: [],
        toolkitRoot: null,
        details: {ldconfig: systemCudaLibraries(), ptxas: ptxasVersion('ptxas')},
      };
    case 'dir': {
      const dir = path.resolve(parsed.path);
      requireCudaRuntime(dir);
      return {spec, libraryDirs: [dir], toolkitRoot: null, details: {}};
    }
    case 'image':
      return extractFromImage(spec, parsed.image);
  }
}

/** Lists CUDA-related libraries known to the system's dynamic loader. */
function systemCudaLibraries(): string[] {
  return capture('ldconfig', ['-p'])
      .split('\n')
      .map(line => line.trim())
      .filter(line => /^lib(cuda|cudart|cudnn|cublas|cufft|curand|cusolver|cusparse)/
                          .test(line));
}

/**
 * Returns the version line of a `ptxas`, or null if there is none. Without
 * `ptxas`, TensorFlow cannot compile some kernels, so whether one was
 * available is part of what a result describes.
 */
export function ptxasVersion(ptxas: string): string | null {
  try {
    const lines = capture(ptxas, ['--version']).trim().split('\n');
    return lines[lines.length - 1];
  } catch {
    return null;
  }
}

/** Throws unless `dir` holds a CUDA runtime library. */
function requireCudaRuntime(dir: string): void {
  if (!existsSync(dir)) {
    throw new Error(`CUDA folder ${dir} does not exist`);
  }
  if (!readdirSync(dir).some(name => name.startsWith('libcudart.so'))) {
    throw new Error(`CUDA folder ${dir} has no libcudart.so*`);
  }
}

/**
 * Bumped whenever extractFromImage copies something different, so that
 * extractions made the old way are redone rather than used.
 */
const IMAGE_LAYOUT_VERSION = 2;

/**
 * Copies the CUDA and cuDNN libraries, and the CUDA tools if the image has
 * them, out of an NVIDIA CUDA container image (for example
 * nvidia/cuda:11.2.2-cudnn8-devel-ubuntu20.04) into the cache, once.
 *
 * Use a -devel image: only those include the tools (bin/ptxas and
 * nvvm/libdevice) TensorFlow needs to compile some GPU kernels. The -runtime
 * images have the libraries alone.
 *
 * This is how we get CUDA versions that are not on PyPI, such as the CUDA
 * 11.2 and cuDNN 8.1 that upstream's TensorFlow 2.9.1 needs. The container
 * only runs `cp`, so it needs no GPU; the libraries are then used on the
 * host. The image must already have been pulled, because pulling is a large
 * download that should not start as a side effect of a test run.
 */
async function extractFromImage(
    spec: string, image: string): Promise<CudaSetup> {
  const imageId = capture('docker', ['image', 'inspect', '--format', '{{.Id}}',
                                     image]).trim();
  const target = path.join(cacheDir, 'cuda-images', imageCacheName(image));
  const libDir = path.join(target, 'lib');
  const binDir = path.join(target, 'bin');
  const manifestPath = path.join(target, 'manifest.json');

  const current = existsSync(manifestPath) &&
      JSON.parse(await readFile(manifestPath, 'utf8')).layoutVersion ===
          IMAGE_LAYOUT_VERSION;
  if (!current) {
    // Extract into a temporary folder and rename it at the end, so that an
    // interrupted extraction is never mistaken for a complete one.
    const partial = `${target}.part`;
    await rm(partial, {recursive: true, force: true});
    await mkdir(path.join(partial, 'lib'), {recursive: true});
    // /usr/local/cuda/lib64 holds CUDA itself; the NVIDIA images install
    // cuDNN into the system library folder. Only shared libraries are
    // copied: -devel images also hold gigabytes of static ones (.a) that a
    // test process cannot use. `cp -P` keeps the version symlinks rather than
    // copying each library several times. (Not `cp -a`: that also tries to
    // keep root's ownership, which the unprivileged user cannot.)
    run('docker', [
      'run', '--rm', '--user', `${process.getuid!()}:${process.getgid!()}`,
      '--volume', `${partial}:/out`, '--entrypoint', 'sh', image, '-c',
      'set -e; ' +
          'cp -P /usr/local/cuda/lib64/*.so* /out/lib/; ' +
          'cp -P /usr/lib/x86_64-linux-gnu/libcudnn*.so* /out/lib/; ' +
          'if [ -d /usr/local/cuda/bin ]; then ' +
          'cp -RP /usr/local/cuda/bin /usr/local/cuda/nvvm /out/; fi',
    ]);
    await writeFile(
        path.join(partial, 'manifest.json'),
        JSON.stringify({image, imageId, layoutVersion: IMAGE_LAYOUT_VERSION},
                       null, 2) + '\n');
    await rm(target, {recursive: true, force: true});
    await rename(partial, target);
  }

  // A re-pulled tag can point at a different image; using libraries copied
  // from the old one would mislabel the results.
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  if (manifest.imageId !== imageId) {
    throw new Error(`${target} was extracted from image ${manifest.imageId}, ` +
                    `but ${image} is now ${imageId}. Delete the folder to ` +
                    `extract the new image.`);
  }
  requireCudaRuntime(libDir);
  const hasTools = existsSync(binDir);
  return {
    spec,
    libraryDirs: [libDir],
    toolkitRoot: hasTools ? target : null,
    details: {
      image,
      imageId,
      ptxas: hasTools ? ptxasVersion(path.join(binDir, 'ptxas')) : null,
    },
  };
}
