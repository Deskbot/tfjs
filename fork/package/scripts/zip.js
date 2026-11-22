// SPDX-License-Identifier: Apache-2.0
'use strict';

/**
 * A minimal zip reader for unpacking Python wheels at install time.
 *
 * Wheels are ordinary zip files (PEP 427). This reads the central directory
 * and streams single entries out through zlib, so memory use stays small
 * however large the wheel (the TensorFlow wheel holds a 1 GB library). It
 * supports what wheels use: stored and deflated entries, and zip64 sizes and
 * offsets. Anything else (encryption, other compression methods, spanned
 * archives) is an error rather than a guess.
 *
 * Format reference: PKWARE's APPNOTE.TXT, sections 4.3 and 4.4.
 */

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const zlib = require('node:zlib');
const {pipeline} = require('node:stream/promises');
const {Transform} = require('node:stream');

const END_OF_CENTRAL_DIRECTORY = 0x06054b50;
const ZIP64_END_LOCATOR = 0x07064b50;
const ZIP64_END_OF_CENTRAL_DIRECTORY = 0x06064b50;
const CENTRAL_DIRECTORY_ENTRY = 0x02014b50;
const LOCAL_FILE_HEADER = 0x04034b50;
const ZIP64_EXTRA_FIELD = 0x0001;

const METHOD_STORED = 0;
const METHOD_DEFLATED = 8;

/** Reads `length` bytes at `position`, failing if the file is shorter. */
async function readAt(handle, position, length) {
  const buffer = Buffer.alloc(length);
  const {bytesRead} = await handle.read(buffer, 0, length, position);
  if (bytesRead !== length) {
    throw new Error(`Zip file ends early: wanted ${length} bytes at ${position}`);
  }
  return buffer;
}

/**
 * Finds the end-of-central-directory record. It sits at the very end,
 * followed only by an optional comment of up to 65,535 bytes, so it is
 * searched for backwards from the end.
 */
async function findEndOfCentralDirectory(handle, fileSize) {
  const searchLength = Math.min(fileSize, 22 + 0xffff);
  const tail = await readAt(handle, fileSize - searchLength, searchLength);
  for (let i = tail.length - 22; i >= 0; i--) {
    if (tail.readUInt32LE(i) === END_OF_CENTRAL_DIRECTORY) {
      return {record: tail.subarray(i), position: fileSize - searchLength + i};
    }
  }
  throw new Error('Not a zip file: no end-of-central-directory record');
}

/**
 * Returns where the central directory starts, how long it is and how many
 * entries it has, reading the zip64 record when the classic one is full.
 */
async function locateCentralDirectory(handle, fileSize) {
  const {record, position} = await findEndOfCentralDirectory(handle, fileSize);
  const disk = record.readUInt16LE(4);
  const directoryDisk = record.readUInt16LE(6);
  if (disk !== 0 || directoryDisk !== 0) {
    throw new Error('Zip archives split over several files are not supported');
  }
  let count = record.readUInt16LE(10);
  let size = record.readUInt32LE(12);
  let offset = record.readUInt32LE(16);

  // 0xFFFF / 0xFFFFFFFF mean "see the zip64 record", which is found through a
  // locator just before the classic record.
  if (count === 0xffff || size === 0xffffffff || offset === 0xffffffff) {
    const locator = await readAt(handle, position - 20, 20);
    if (locator.readUInt32LE(0) !== ZIP64_END_LOCATOR) {
      throw new Error('Zip64 end-of-central-directory locator is missing');
    }
    const zip64Position = Number(locator.readBigUInt64LE(8));
    const zip64 = await readAt(handle, zip64Position, 56);
    if (zip64.readUInt32LE(0) !== ZIP64_END_OF_CENTRAL_DIRECTORY) {
      throw new Error('Zip64 end-of-central-directory record is missing');
    }
    count = Number(zip64.readBigUInt64LE(32));
    size = Number(zip64.readBigUInt64LE(40));
    offset = Number(zip64.readBigUInt64LE(48));
  }
  return {count, size, offset};
}

/**
 * Replaces 32-bit sizes and offsets marked 0xFFFFFFFF with their 64-bit
 * values from the zip64 extra field, which lists them in a fixed order and
 * only when marked.
 */
function applyZip64Extra(entry, extra) {
  for (let i = 0; i + 4 <= extra.length;) {
    const id = extra.readUInt16LE(i);
    const length = extra.readUInt16LE(i + 2);
    if (id === ZIP64_EXTRA_FIELD) {
      let field = i + 4;
      for (const key of ['uncompressedSize', 'compressedSize', 'localHeaderOffset']) {
        if (entry[key] === 0xffffffff) {
          entry[key] = Number(extra.readBigUInt64LE(field));
          field += 8;
        }
      }
      return;
    }
    i += 4 + length;
  }
  if (entry.uncompressedSize === 0xffffffff || entry.compressedSize === 0xffffffff ||
      entry.localHeaderOffset === 0xffffffff) {
    throw new Error(`${entry.name}: zip64 values are marked but missing`);
  }
}

/**
 * Lists a zip file's entries: name, sizes, CRC-32, compression method, Unix
 * mode (0 if the archive did not record one) and where its data starts.
 */
async function listEntries(zipPath) {
  const handle = await fsp.open(zipPath, 'r');
  try {
    const {size: fileSize} = await handle.stat();
    const directory = await locateCentralDirectory(handle, fileSize);
    const buffer = await readAt(handle, directory.offset, directory.size);
    const entries = [];
    let position = 0;
    for (let n = 0; n < directory.count; n++) {
      if (buffer.readUInt32LE(position) !== CENTRAL_DIRECTORY_ENTRY) {
        throw new Error(`Corrupt central directory at entry ${n}`);
      }
      const nameLength = buffer.readUInt16LE(position + 28);
      const extraLength = buffer.readUInt16LE(position + 30);
      const commentLength = buffer.readUInt16LE(position + 32);
      const nameStart = position + 46;
      const entry = {
        name: buffer.toString('utf8', nameStart, nameStart + nameLength),
        flags: buffer.readUInt16LE(position + 8),
        method: buffer.readUInt16LE(position + 10),
        crc32: buffer.readUInt32LE(position + 16),
        compressedSize: buffer.readUInt32LE(position + 20),
        uncompressedSize: buffer.readUInt32LE(position + 24),
        // The high 16 bits of the external attributes hold the Unix mode when
        // the archive was made on Unix, as wheels are.
        mode: buffer.readUInt32LE(position + 38) >>> 16,
        localHeaderOffset: buffer.readUInt32LE(position + 42),
      };
      applyZip64Extra(entry, buffer.subarray(nameStart + nameLength,
                                             nameStart + nameLength + extraLength));
      entries.push(entry);
      position = nameStart + nameLength + extraLength + commentLength;
    }
    return entries;
  } finally {
    await handle.close();
  }
}

/** A pass-through stream that computes a CRC-32 and counts bytes. */
function checksumStream() {
  let crc = 0;
  let length = 0;
  const stream = new Transform({
    transform(chunk, _encoding, callback) {
      crc = zlib.crc32(chunk, crc);
      length += chunk.length;
      callback(null, chunk);
    },
  });
  stream.result = () => ({crc, length});
  return stream;
}

/**
 * Throws unless `name` is a safe relative path. A malicious archive could
 * otherwise write outside the target folder ("zip slip").
 */
function checkEntryName(name) {
  if (name.startsWith('/') || name.includes('\\') ||
      name.split('/').some(part => part === '..')) {
    throw new Error(`Unsafe path in zip file: ${name}`);
  }
}

/**
 * Writes one entry (from listEntries) to `destination`, checking its size
 * and CRC-32, and keeping its executable bit (ptxas, for one, must stay
 * executable). Writes to a temporary name first, so a failed extraction
 * never leaves a file that looks complete.
 */
async function extractEntry(zipPath, entry, destination) {
  checkEntryName(entry.name);
  if (entry.flags & 0x1) throw new Error(`${entry.name} is encrypted`);
  if (entry.method !== METHOD_STORED && entry.method !== METHOD_DEFLATED) {
    throw new Error(`${entry.name} uses unsupported compression method ${entry.method}`);
  }
  const fileType = entry.mode & 0o170000;
  if (fileType !== 0 && fileType !== 0o100000) {
    // Wheels hold only regular files; a symlink or device is unexpected.
    throw new Error(`${entry.name} is not a regular file (mode ${entry.mode.toString(8)})`);
  }

  // The local header repeats the name and has its own extra field, whose
  // length can differ from the central directory's, so the data's start must
  // be read from it.
  const handle = await fsp.open(zipPath, 'r');
  let dataStart;
  try {
    const header = await readAt(handle, entry.localHeaderOffset, 30);
    if (header.readUInt32LE(0) !== LOCAL_FILE_HEADER) {
      throw new Error(`${entry.name}: local file header is missing`);
    }
    dataStart = entry.localHeaderOffset + 30 + header.readUInt16LE(26) +
        header.readUInt16LE(28);
  } finally {
    await handle.close();
  }

  await fsp.mkdir(path.dirname(destination), {recursive: true});
  const partial = `${destination}.part`;
  const checksum = checksumStream();
  const stages = [];
  if (entry.compressedSize > 0) {
    stages.push(fs.createReadStream(zipPath, {
      start: dataStart, end: dataStart + entry.compressedSize - 1}));
  } else {
    // An empty entry: createReadStream cannot express a zero-length range.
    stages.push(require('node:stream').Readable.from([]));
  }
  if (entry.method === METHOD_DEFLATED) stages.push(zlib.createInflateRaw());
  stages.push(checksum, fs.createWriteStream(partial));
  await pipeline(stages);

  const {crc, length} = checksum.result();
  if (length !== entry.uncompressedSize || crc !== entry.crc32) {
    await fsp.rm(partial, {force: true});
    throw new Error(`${entry.name} is corrupt: got ${length} bytes with CRC ` +
                    `${crc.toString(16)}, expected ${entry.uncompressedSize} ` +
                    `with ${entry.crc32.toString(16)}`);
  }
  const executable = (entry.mode & 0o111) !== 0;
  await fsp.chmod(partial, executable ? 0o755 : 0o644);
  await fsp.rename(partial, destination);
}

module.exports = {listEntries, extractEntry, checkEntryName};
