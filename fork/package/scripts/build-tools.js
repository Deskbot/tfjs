// SPDX-License-Identifier: Apache-2.0
'use strict';

/**
 * Checks that the tools node-gyp needs to compile the addon are installed,
 * so that a missing one stops the install with a clear message before the
 * 3 GB download, rather than with a node-gyp error afterwards.
 *
 * It looks the tools up the way node-gyp and make will:
 *  - Python: $PYTHON or $npm_config_python if set, otherwise python3;
 *  - the C++ compiler: $CXX if set (make's default is g++);
 *  - make.
 */

const fs = require('node:fs');
const path = require('node:path');

/** Returns true if `command` is an executable path, or on PATH. */
function isOnPath(command, pathVariable) {
  const candidates = command.includes('/') ?
      [command] :
      (pathVariable ?? '').split(path.delimiter).filter(Boolean)
          .map(dir => path.join(dir, command));
  return candidates.some(file => {
    try {
      fs.accessSync(file, fs.constants.X_OK);
      return fs.statSync(file).isFile();
    } catch {
      return false;
    }
  });
}

/**
 * Lists the build tools that cannot be found, as {tool, command} pairs.
 * Only the first word of $CXX is the program (it may carry flags).
 */
function missingBuildTools(env = process.env) {
  const tools = [
    {tool: 'Python 3', command: env.PYTHON || env.npm_config_python || 'python3'},
    {tool: 'a C++ compiler', command: (env.CXX || 'g++').trim().split(/\s+/)[0]},
    {tool: 'make', command: 'make'},
  ];
  return tools.filter(({command}) => !isOnPath(command, env.PATH));
}

/** Throws, naming what is missing and how to install it, if any tool is. */
function checkBuildTools(env = process.env) {
  const missing = missingBuildTools(env);
  if (missing.length === 0) return;
  const list = missing.map(({tool, command}) => `${tool} (${command})`).join(', ');
  throw new Error(
      `Compiling this package's native addon needs ${list}, which could ` +
      `not be found. Install them, then run npm install again:\n` +
      `  Debian, Ubuntu: sudo apt install build-essential python3\n` +
      `  Fedora:         sudo dnf install gcc-c++ make python3`);
}

module.exports = {checkBuildTools, isOnPath, missingBuildTools};
