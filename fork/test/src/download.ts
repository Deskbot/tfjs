// SPDX-License-Identifier: Apache-2.0

import {createHash} from 'node:crypto';
import {createReadStream, createWriteStream, existsSync} from 'node:fs';
import {mkdir, rename, rm} from 'node:fs/promises';
import path from 'node:path';
import {Readable} from 'node:stream';
import {pipeline} from 'node:stream/promises';

/** Returns the SHA-256 of a file as lower-case hex. */
export async function sha256OfFile(file: string): Promise<string> {
  const hash = createHash('sha256');
  await pipeline(createReadStream(file), hash);
  return hash.digest('hex');
}

/**
 * Downloads a file into the cache, or reuses a cached copy, and checks it
 * against a pinned SHA-256.
 *
 * Every download has a pinned digest so that a test run always uses
 * exactly the bytes the baseline used; a changed file upstream shows up as
 * an error instead of as unexplained test differences. A cached file that
 * no longer matches is not replaced automatically, because that would hide
 * the same problem.
 */
export async function downloadVerified(
    url: string, destination: string, expectedSha256: string): Promise<void> {
  if (!existsSync(destination)) {
    await mkdir(path.dirname(destination), {recursive: true});
    // Write to a temporary name first so that an interrupted download never
    // looks like a complete one.
    const partial = `${destination}.part`;
    console.log(`Downloading ${url}`);
    const response = await fetch(url);
    if (!response.ok || response.body === null) {
      throw new Error(`Download of ${url} failed: HTTP ${response.status}`);
    }
    await pipeline(Readable.fromWeb(response.body), createWriteStream(partial));
    const actual = await sha256OfFile(partial);
    if (actual !== expectedSha256) {
      await rm(partial);
      throw new Error(`${url} has SHA-256 ${actual}, but ${expectedSha256} ` +
                      `is pinned. Refusing to use it.`);
    }
    await rename(partial, destination);
    return;
  }
  const actual = await sha256OfFile(destination);
  if (actual !== expectedSha256) {
    throw new Error(`Cached ${destination} has SHA-256 ${actual}, but ` +
                    `${expectedSha256} is pinned. Delete it to download ` +
                    `it again.`);
  }
}
