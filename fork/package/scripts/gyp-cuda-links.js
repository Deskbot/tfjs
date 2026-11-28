// SPDX-License-Identifier: Apache-2.0
'use strict';

/**
 * Prints the linker arguments binding.gyp needs so that TensorFlow can open
 * cuSOLVER, when the package installed CUDA from the NVIDIA wheels.
 *
 * Why: TensorFlow opens its CUDA libraries with dlopen, by soname, from
 * libtensorflow_framework.so.2. dlopen searches the RUNPATH of the library
 * that calls it. The wheel's libtensorflow_framework.so.2 lists every
 * NVIDIA wheel's folder except cusolver's (only libtensorflow_cc.so.2 lists
 * that one), so the GPU is silently skipped: "Could not load dynamic library
 * 'libcusolver.so.11'", then "Skipping registering GPU devices". (How
 * Python installs of TensorFlow avoid this has not been looked into.)
 *
 * Linking the addon against cuSOLVER loads it when the addon loads, and
 * dlopen of an already-loaded soname returns that library without
 * searching. cuSOLVER finds its own dependencies through its own RUNPATH.
 *
 * Prints nothing when deps/ has no cuSOLVER (TFJS_NODE_GPU_CONTINUED_CUDA=system): the
 * system's CUDA is then in the loader's normal search path.
 */

const fs = require('node:fs');
const path = require('node:path');

/** Libraries TensorFlow dlopens that its own RUNPATH does not cover. */
const UNREACHABLE_LIBRARIES = [{folder: 'cusolver', name: 'libcusolver'}];

/**
 * Returns the linker arguments for the libraries in `depsDir`, as a list.
 * Throws if a library folder exists but holds no single versioned library,
 * since that means the wheel's layout changed and needs a look.
 */
function linkArguments(depsDir) {
  const args = [];
  for (const {folder, name} of UNREACHABLE_LIBRARIES) {
    const libDir = path.join(depsDir, 'nvidia', folder, 'lib');
    if (!fs.existsSync(libDir)) continue;
    const pattern = new RegExp(`^${name}\\.so\\.\\d+$`);
    const files = fs.readdirSync(libDir).filter(file => pattern.test(file));
    if (files.length !== 1) {
      throw new Error(`Expected one ${name}.so.<major> in ${libDir}, found ` +
                      `${files.length ? files.join(', ') : 'none'}`);
    }
    // Keep the dependency although the addon calls nothing in it. The
    // matching rpath is in binding.gyp: gyp splits this script's output like
    // a shell would, which would strip the escaping $ORIGIN needs.
    args.push('-Wl,--no-as-needed', `-L${libDir}`, `-l:${files[0]}`,
              '-Wl,--as-needed');
  }
  return args;
}

module.exports = {linkArguments};

if (require.main === module) {
  // gyp's <!@(...) splits this output on whitespace into list items.
  console.log(linkArguments(path.join(__dirname, '..', 'deps')).join(' '));
}
