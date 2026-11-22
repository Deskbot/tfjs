// SPDX-License-Identifier: Apache-2.0
//
// Turns a commit of tfjs-node into something the tests can run: exported
// source, compiled addon and compiled TypeScript.

import {readFile} from 'node:fs/promises';
import path from 'node:path';

import {containerPath, dockerRunScript, harnessDir, repoRoot} from './paths.ts';
import {capture, run} from './process.ts';

/** Resolves a git revision (branch, tag or hash) to a full commit hash. */
export function resolveCommit(revision: string): string {
  return capture('git', ['-C', repoRoot, 'rev-parse', '--verify',
                         `${revision}^{commit}`]).trim();
}

/** The fork's own package, in fork/package/. */
export const FORK_PACKAGE = 'bridge-for-tensorflow-to-node';

/** The packages the harness can assemble: upstream's two and the fork's. */
export type PackageName = 'tfjs-node' | 'tfjs-node-gpu' | typeof FORK_PACKAGE;

export function isPackageName(name: string): name is PackageName {
  return name === 'tfjs-node' || name === 'tfjs-node-gpu' || name === FORK_PACKAGE;
}

/** Where each package lives in the repository, and the script that copies
 * tfjs-node's sources into it (none for tfjs-node itself). */
const PACKAGE_LAYOUT: Record<PackageName, {folder: string, prep: string | null}> = {
  'tfjs-node': {folder: 'tfjs-node', prep: null},
  'tfjs-node-gpu': {folder: 'tfjs-node-gpu', prep: 'prep-gpu.sh'},
  [FORK_PACKAGE]: {folder: 'fork/package', prep: 'prep.sh'},
};

/**
 * Exports the package as it is at `commit` into `runDir`, at the same path
 * as in the repository, and returns that folder.
 *
 * `git archive` takes the committed tree, not the working copy, so a result
 * always describes a commit that anyone can check out again.
 *
 * tfjs-node-gpu has no sources of its own: upstream's prep-gpu.sh copies
 * them in from tfjs-node, and we run that script rather than copy them
 * ourselves. The difference matters: tfjs-node turns on GPU-only behaviour
 * when its package.json name is @tensorflow/tfjs-node-gpu
 * (NodeJSKernelBackend.isGPUPackage), not when it finds a GPU. The fork's
 * package is assembled the same way, by its own prep.sh.
 */
export function exportSource(commit: string, runDir: string,
                             packageName: PackageName): string {
  const archive = path.join(runDir, 'source.tar');
  const layout = PACKAGE_LAYOUT[packageName];
  const folders = layout.folder === 'tfjs-node' ? ['tfjs-node'] :
                                                 ['tfjs-node', layout.folder];
  run('git', ['-C', repoRoot, 'archive', '--format=tar', `--output=${archive}`,
              commit, ...folders]);
  run('tar', ['-xf', archive, '-C', runDir]);
  const packageDir = path.join(runDir, ...layout.folder.split('/'));
  if (layout.prep !== null) {
    run('bash', [layout.prep], {cwd: packageDir});
  }
  return packageDir;
}

/**
 * Picks the N-API version to build for, the way node-pre-gyp does when it
 * loads the addon: the highest version in package.json's
 * binary.napi_versions that this Node supports. The build and the loader
 * must agree, or the loader looks in the wrong folder.
 */
export function chooseNapiVersion(napiVersions: number[],
                                  nodeNapiVersion: number): number {
  const usable = napiVersions.filter(version => version <= nodeNapiVersion);
  if (usable.length === 0) {
    throw new Error(`None of the N-API versions ${napiVersions.join(', ')} ` +
                    `is supported by this Node (N-API ${nodeNapiVersion})`);
  }
  return Math.max(...usable);
}

/**
 * Compiles the native addon in the build container, where node-pre-gyp
 * would normally do it at install time. Returns the N-API version built.
 */
export async function buildAddon(sourceDir: string): Promise<number> {
  const pkg = JSON.parse(
      await readFile(path.join(sourceDir, 'package.json'), 'utf8'));
  const napiVersion = chooseNapiVersion(pkg.binary.napi_versions,
                                        Number(process.versions.napi));
  const modulePath = pkg.binary.module_path.replace(
      '{napi_build_version}', String(napiVersion));
  const nodeGyp = path.join(harnessDir, 'node_modules', 'node-gyp', 'bin',
                            'node-gyp.js');
  run(dockerRunScript, [
    'node', containerPath(nodeGyp), 'rebuild',
    `--directory=${containerPath(sourceDir)}`,
    // The container's Node is installed from the official tarball, which
    // includes its headers; using them avoids a download per build.
    '--nodedir=/usr/local',
    // The variables node-pre-gyp would pass; binding.gyp needs them.
    `--module_name=${pkg.binary.module_name}`,
    `--module_path=${containerPath(path.resolve(sourceDir, modulePath))}`,
    `--napi_build_version=${napiVersion}`,
  ]);
  return napiVersion;
}
