// SPDX-License-Identifier: Apache-2.0
'use strict';

/**
 * Downloads the TensorFlow and NVIDIA CUDA wheels pinned in deps-lock.json
 * and unpacks the parts the addon needs into deps/.
 *
 * A wheel (.whl) is Python's package format: a zip archive whose contents
 * pip copies as they are into site-packages/. Google publishes TensorFlow's
 * compiled libraries on PyPI only as wheels (the `tensorflow` package), and
 * NVIDIA publishes CUDA and cuDNN the same way (the `nvidia-*` packages).
 * We use them, even though nothing here involves Python, because they hold
 * current prebuilt libraries and TensorFlow's libraries are built to find
 * CUDA where the NVIDIA wheels put it (see below). Neither Python nor pip is
 * needed:
 * this script downloads the wheels and unzips the files it wants from them.
 *
 * What ends up in deps/:
 *
 *   deps/tensorflow/libtensorflow_cc.so.2, libtensorflow_framework.so.2
 *   deps/tensorflow/include/...   the C API headers (needed only to compile)
 *   deps/nvidia/<library>/lib/... CUDA and cuDNN
 *   deps/nvidia/cuda_nvcc/bin/ptxas, nvvm/libdevice/...
 *
 * This copies the layout pip gives a Python install (site-packages/tensorflow
 * next to site-packages/nvidia), because TensorFlow's libraries look for CUDA
 * relative to themselves in exactly that layout (their RUNPATH is
 * $ORIGIN/../nvidia/<library>/lib). So no LD_LIBRARY_PATH is needed.
 *
 * Nothing is redistributed: the wheels come straight from PyPI to the
 * user's machine, under their own licences.
 *
 * Environment variables:
 *   TFJS_NODE_GPU_CONTINUED_CACHE  where downloaded wheels are kept, so that reinstalling
 *                    does not download 3 GB again (default
 *                    ~/.cache/tfjs-node-gpu-continued)
 *   TFJS_NODE_GPU_CONTINUED_CUDA   "download" (default) to install the pinned CUDA
 *                    wheels, or "system" to use CUDA installed on the
 *                    machine instead (it must suit the pinned TensorFlow)
 *
 * Run directly (node scripts/deps.js) or through install.js.
 */

const crypto = require('node:crypto');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {Readable, Transform} = require('node:stream');
const {pipeline} = require('node:stream/promises');

const {extractEntry, listEntries} = require('./zip.js');

const PACKAGE_DIR = path.join(__dirname, '..');
const DEPS_DIR = path.join(PACKAGE_DIR, 'deps');
const LOCK_PATH = path.join(__dirname, 'deps-lock.json');
const STAMP_PATH = path.join(DEPS_DIR, 'installed.json');

/**
 * The files taken from the TensorFlow wheel. The headers are the ones the
 * binding includes (found with `g++ -MM`); the wheel's full include folder
 * is 430 MB.
 */
const TENSORFLOW_FILES = [
  'tensorflow/libtensorflow_cc.so.2',
  'tensorflow/libtensorflow_framework.so.2',
];
const TENSORFLOW_HEADER_PREFIXES = [
  'tensorflow/include/tensorflow/c/',
  'tensorflow/include/tensorflow/core/platform/ctstring',
  'tensorflow/include/tsl/platform/ctstring',
  'tensorflow/include/xla/tsl/c/',
];

/**
 * Whether a file from an NVIDIA wheel is needed at run time. Everything
 * under nvidia/ is, except headers and static libraries (used only to build
 * CUDA programs) and Python files.
 */
function isNeededNvidiaFile(name) {
  return name.startsWith('nvidia/') &&
      !name.includes('/include/') && !name.endsWith('.a') &&
      !name.endsWith('.py') && !name.includes('/__pycache__/');
}

function isNeededTensorFlowFile(name) {
  return TENSORFLOW_FILES.includes(name) ||
      TENSORFLOW_HEADER_PREFIXES.some(prefix => name.startsWith(prefix));
}

/** Reads the CUDA mode, rejecting anything but the two known values. */
function cudaMode(env) {
  const mode = env.TFJS_NODE_GPU_CONTINUED_CUDA ?? 'download';
  if (mode !== 'download' && mode !== 'system') {
    throw new Error(`TFJS_NODE_GPU_CONTINUED_CUDA must be "download" or "system", not "${mode}"`);
  }
  return mode;
}

function cacheDir(env) {
  return env.TFJS_NODE_GPU_CONTINUED_CACHE ??
      path.join(os.homedir(), '.cache', 'tfjs-node-gpu-continued');
}

/** A pass-through stream that computes a SHA-256. */
function hashingStream() {
  const hash = crypto.createHash('sha256');
  const stream = new Transform({
    transform(chunk, _encoding, callback) {
      hash.update(chunk);
      callback(null, chunk);
    },
  });
  stream.digest = () => hash.digest('hex');
  return stream;
}

async function sha256OfFile(file) {
  const hash = crypto.createHash('sha256');
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

/**
 * Makes sure the cache holds `wheel` with its pinned SHA-256, downloading it
 * if needed, and returns its path. A cached file that does not match is an
 * error rather than something to replace silently, since it means the
 * cache has been tampered with or damaged.
 */
async function fetchWheel(wheel, cache) {
  const file = path.join(cache, wheel.filename);
  if (fs.existsSync(file)) {
    const actual = await sha256OfFile(file);
    if (actual !== wheel.sha256) {
      throw new Error(`Cached ${file} has SHA-256 ${actual}, but ${wheel.sha256} ` +
                      `is pinned. Delete it to download it again.`);
    }
    return file;
  }

  await fsp.mkdir(cache, {recursive: true});
  const partial = `${file}.part`;
  console.log(`Downloading ${wheel.filename} (${(wheel.size / 2 ** 20).toFixed(0)} MiB)`);
  const response = await fetch(wheel.url);
  if (!response.ok || response.body === null) {
    throw new Error(`Download of ${wheel.url} failed: HTTP ${response.status}`);
  }
  const hashing = hashingStream();
  await pipeline(Readable.fromWeb(response.body), hashing,
                 fs.createWriteStream(partial));
  const actual = hashing.digest();
  if (actual !== wheel.sha256) {
    await fsp.rm(partial, {force: true});
    throw new Error(`${wheel.url} has SHA-256 ${actual}, but ${wheel.sha256} is ` +
                    `pinned. Refusing to use it.`);
  }
  await fsp.rename(partial, file);
  return file;
}

/** Whether a zip entry is a folder (which has no data: folders are made
 * as their files are written). */
function isDirectoryEntry(name) {
  return name.endsWith('/');
}

/**
 * Unpacks the entries of a wheel that `isNeeded` selects into `target`. A
 * wheel is an ordinary zip file, so the zip reader is all that is needed.
 * Entry names are paths relative to site-packages/, which is why the result
 * mirrors a pip install.
 */
async function unpack(wheelPath, isNeeded, target) {
  const entries = (await listEntries(wheelPath))
      .filter(entry => !isDirectoryEntry(entry.name) && isNeeded(entry.name));
  if (entries.length === 0) {
    throw new Error(`${path.basename(wheelPath)} has none of the expected files`);
  }
  for (const entry of entries) {
    await extractEntry(wheelPath, entry, path.join(target, ...entry.name.split('/')));
  }
  return entries.length;
}

/** What installed.json records, to tell whether deps/ is up to date. */
function stampFor(lock, mode) {
  return {tensorflow: lock.tensorflow.sha256, cuda: mode === 'system' ? 'system' :
                                                    lock.cuda.map(wheel => wheel.sha256)};
}

/**
 * Installs deps/ unless it already matches the lock file and CUDA mode.
 * Builds the new deps/ next to the old one and swaps it in at the end, so an
 * interrupted install leaves the previous one intact.
 */
async function installDeps(env = process.env) {
  const lock = JSON.parse(await fsp.readFile(LOCK_PATH, 'utf8'));
  const mode = cudaMode(env);
  const stamp = stampFor(lock, mode);
  if (fs.existsSync(STAMP_PATH) &&
      JSON.stringify(JSON.parse(await fsp.readFile(STAMP_PATH, 'utf8'))) ===
          JSON.stringify(stamp)) {
    console.log('TensorFlow and CUDA libraries are already installed');
    return;
  }

  const cache = cacheDir(env);
  const wheels = mode === 'download' ? [lock.tensorflow, ...lock.cuda] : [lock.tensorflow];
  const total = wheels.reduce((sum, wheel) => sum + wheel.size, 0);
  console.log(`Installing TensorFlow ${lock.tensorflow.version}` +
              (mode === 'download' ? ' and CUDA' : ' (using the system CUDA)') +
              `: ${(total / 2 ** 30).toFixed(1)} GiB of wheels, cached in ${cache}`);

  const staging = `${DEPS_DIR}.part`;
  await fsp.rm(staging, {recursive: true, force: true});
  const tfWheel = await fetchWheel(lock.tensorflow, cache);
  await unpack(tfWheel, isNeededTensorFlowFile, staging);
  if (mode === 'download') {
    for (const wheel of lock.cuda) {
      await unpack(await fetchWheel(wheel, cache), isNeededNvidiaFile, staging);
    }
  }
  await fsp.writeFile(path.join(staging, 'installed.json'),
                      JSON.stringify(stamp, null, 2) + '\n');
  await fsp.rm(DEPS_DIR, {recursive: true, force: true});
  await fsp.rename(staging, DEPS_DIR);
  console.log('TensorFlow and CUDA libraries installed');
}

module.exports = {installDeps, isDirectoryEntry, isNeededNvidiaFile, isNeededTensorFlowFile,
                  cudaMode};

if (require.main === module) {
  installDeps().catch(error => {
    console.error(error.message);
    process.exit(1);
  });
}
