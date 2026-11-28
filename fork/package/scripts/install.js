// SPDX-License-Identifier: Apache-2.0
'use strict';

/**
 * The package's npm install script: installs the TensorFlow and CUDA
 * libraries (see deps.js), then compiles the native addon.
 *
 * Compiling needs a C++ compiler, make and Python 3 on the machine, as for
 * any native addon; build-tools.js checks for them first.
 *
 * TFJS_NODE_GPU_CONTINUED_SKIP_BUILD=1 skips the compile, for builds done elsewhere (the
 * test harness compiles in its build container).
 */

const {spawnSync} = require('node:child_process');
const path = require('node:path');

const {checkBuildTools} = require('./build-tools.js');
const {installDeps} = require('./deps.js');

const PACKAGE_DIR = path.join(__dirname, '..');

/**
 * Picks the N-API version to build for the way node-pre-gyp does when it
 * loads the addon: the highest in binary.napi_versions that this Node
 * supports. The build and the loader must agree on the folder.
 */
function napiVersion(pkg) {
  const supported = Number(process.versions.napi);
  const usable = pkg.binary.napi_versions.filter(version => version <= supported);
  if (usable.length === 0) {
    throw new Error(`This Node supports N-API ${supported}, but the addon ` +
                    `needs one of ${pkg.binary.napi_versions.join(', ')}`);
  }
  return Math.max(...usable);
}

/** Compiles the addon with the node-gyp that npm provides to install scripts. */
function buildAddon() {
  const nodeGyp = process.env.npm_config_node_gyp;
  if (!nodeGyp) {
    throw new Error('npm_config_node_gyp is not set. Run this through ' +
                    '`npm install`, which provides node-gyp.');
  }
  const pkg = require(path.join(PACKAGE_DIR, 'package.json'));
  const version = napiVersion(pkg);
  const modulePath = path.resolve(
      PACKAGE_DIR, pkg.binary.module_path.replace('{napi_build_version}', String(version)));
  const result = spawnSync(process.execPath, [
    nodeGyp, 'rebuild', `--directory=${PACKAGE_DIR}`,
    `--module_name=${pkg.binary.module_name}`, `--module_path=${modulePath}`,
    `--napi_build_version=${version}`,
  ], {stdio: 'inherit'});
  if (result.status !== 0) {
    throw new Error('Compiling the native addon failed; see the output above');
  }
}

async function main() {
  const build = process.env.TFJS_NODE_GPU_CONTINUED_SKIP_BUILD !== '1';
  // Check before the download, so a missing tool costs seconds, not 3 GB.
  if (build) checkBuildTools();
  await installDeps();
  if (!build) {
    console.log('TFJS_NODE_GPU_CONTINUED_SKIP_BUILD=1: not compiling the addon');
    return;
  }
  buildAddon();
}

main().catch(error => {
  console.error(error.message);
  process.exit(1);
});
