// SPDX-License-Identifier: Apache-2.0
//
// Small wrappers round child_process that throw on failure, so that a failed
// step stops the run with a clear message instead of carrying on with a
// half-built tree.

import {spawnSync, type SpawnSyncOptions} from 'node:child_process';

/** Runs a command with its output shown, throwing if it fails. */
export function run(command: string, args: string[],
                    options: SpawnSyncOptions = {}): void {
  const result = spawnSync(command, args, {stdio: 'inherit', ...options});
  if (result.error) {
    throw new Error(`Could not start ${command}: ${result.error.message}`);
  }
  if (result.status !== 0) {
    throw new Error(`${command} ${args.join(' ')} failed with ` +
                    (result.signal ? `signal ${result.signal}` :
                                     `exit code ${result.status}`));
  }
}

/** Runs a command and returns its standard output, throwing if it fails. */
export function capture(command: string, args: string[],
                        options: SpawnSyncOptions = {}): string {
  const result = spawnSync(
      command, args,
      {encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...options});
  if (result.error) {
    throw new Error(`Could not start ${command}: ${result.error.message}`);
  }
  if (result.status !== 0) {
    throw new Error(`${command} ${args.join(' ')} failed with exit code ` +
                    `${result.status}: ${String(result.stderr).trim()}`);
  }
  return String(result.stdout);
}
