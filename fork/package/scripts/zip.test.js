// SPDX-License-Identifier: Apache-2.0
'use strict';

const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {before, test} = require('node:test');

const {checkEntryName, extractEntry, listEntries} = require('./zip.js');

// The test archives are made by tools/make-zip-fixtures.py at the start of
// each run rather than committed, because a binary file in the repository
// cannot be audited, but the script that makes it can. Python 3 is always
// available here, because node-gyp needs it to build the addon.
const FIXTURE_SCRIPT = path.join(__dirname, '..', 'tools', 'make-zip-fixtures.py');
let fixtureDir;

before(() => {
  fixtureDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zip-fixtures-'));
  // -I isolates Python from the environment and the current folder, so only
  // the standard library's zipfile is used.
  execFileSync('python3', ['-I', FIXTURE_SCRIPT, fixtureDir], {stdio: 'inherit'});
});

const fixture = name => path.join(fixtureDir, name);

/** A fresh, empty folder for one test's output. */
function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'zip-test-'));
}

async function entryNamed(zipPath, name) {
  const entry = (await listEntries(zipPath)).find(e => e.name === name);
  assert.ok(entry, `${name} is in ${zipPath}`);
  return entry;
}

test('listEntries_basicArchive_returnsEveryEntry', async () => {
  // The archive also has a comment after the end record, which the search
  // for that record must skip over.
  const entries = await listEntries(fixture('basic.zip'));

  assert.deepEqual(entries.map(e => e.name), [
    'pkg/stored.txt', 'pkg/deflated.txt', 'pkg/bin/tool', 'pkg/empty.txt']);
  assert.equal(entries[1].uncompressedSize, 'deflated text '.length * 200);
  assert.equal(entries[2].mode & 0o777, 0o755);
});

test('extractEntry_storedAndDeflated_writeOriginalBytes', async () => {
  const out = tempDir();
  for (const [name, expected] of [
           ['pkg/stored.txt', 'stored text\n'],
           ['pkg/deflated.txt', 'deflated text '.repeat(200)]]) {
    const destination = path.join(out, path.basename(name));

    await extractEntry(fixture('basic.zip'),
                       await entryNamed(fixture('basic.zip'), name), destination);

    assert.equal(fs.readFileSync(destination, 'utf8'), expected);
  }
});

test('extractEntry_executableEntry_keepsExecutableBit', async () => {
  const destination = path.join(tempDir(), 'tool');

  await extractEntry(fixture('basic.zip'),
                     await entryNamed(fixture('basic.zip'), 'pkg/bin/tool'), destination);

  assert.equal(fs.statSync(destination).mode & 0o777, 0o755);
});

test('extractEntry_emptyEntry_writesEmptyFile', async () => {
  const destination = path.join(tempDir(), 'empty.txt');

  await extractEntry(fixture('basic.zip'),
                     await entryNamed(fixture('basic.zip'), 'pkg/empty.txt'), destination);

  assert.equal(fs.readFileSync(destination, 'utf8'), '');
});

test('extractEntry_zip64Archive_readsSizesFromExtraField', async () => {
  const out = tempDir();
  const entries = await listEntries(fixture('zip64.zip'));

  assert.deepEqual(entries.map(e => e.name), ['big/one.txt', 'big/two.txt']);
  await extractEntry(fixture('zip64.zip'), entries[1], path.join(out, 'two.txt'));
  assert.equal(fs.readFileSync(path.join(out, 'two.txt'), 'utf8'),
               'big/two.txt'.repeat(100));
});

test('extractEntry_wrongChecksum_throwsAndLeavesNoFile', async () => {
  // Given an entry whose recorded CRC does not match its data, as in a
  // corrupted download, nothing must be left behind that looks complete.
  const entry = await entryNamed(fixture('basic.zip'), 'pkg/deflated.txt');
  const destination = path.join(tempDir(), 'deflated.txt');

  await assert.rejects(
      extractEntry(fixture('basic.zip'), {...entry, crc32: entry.crc32 ^ 1}, destination),
      /is corrupt/);
  assert.equal(fs.existsSync(destination), false);
  assert.equal(fs.existsSync(`${destination}.part`), false);
});

test('extractEntry_parentDirectoryInName_throws', async () => {
  const [entry] = await listEntries(fixture('unsafe.zip'));

  await assert.rejects(
      extractEntry(fixture('unsafe.zip'), entry, path.join(tempDir(), 'x')),
      /Unsafe path/);
});

test('checkEntryName_unsafeNames_throw', () => {
  for (const name of ['/etc/passwd', 'a/../../b', 'a\\b']) {
    assert.throws(() => checkEntryName(name), /Unsafe path/, name);
  }
  assert.doesNotThrow(() => checkEntryName('nvidia/cudnn/lib/libcudnn.so.9'));
});

test('listEntries_notAZip_throws', async () => {
  const file = path.join(tempDir(), 'not.zip');
  fs.writeFileSync(file, 'plain text, long enough to search through '.repeat(3));

  await assert.rejects(listEntries(file), /Not a zip file/);
});

test('listEntries_classicEndRecordOverflowed_usesZip64EndRecord', async () => {
  // Given an archive whose classic end record says "see zip64" (as a real
  // archive over 65,535 entries or 4 GiB does), the counts and offsets must
  // come from the zip64 end record. The fixture has a zip64 end record with
  // the true values, so mark the classic record's fields as overflowed.
  const bytes = fs.readFileSync(fixture('zip64.zip'));
  const end = bytes.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  bytes.writeUInt16LE(0xffff, end + 8);      // entries on this disk
  bytes.writeUInt16LE(0xffff, end + 10);     // entries in all
  bytes.writeUInt32LE(0xffffffff, end + 12); // central directory size
  bytes.writeUInt32LE(0xffffffff, end + 16); // central directory offset
  const file = path.join(tempDir(), 'overflowed.zip');
  fs.writeFileSync(file, bytes);

  const entries = await listEntries(file);

  assert.deepEqual(entries.map(e => e.name), ['big/one.txt', 'big/two.txt']);
});
