# SPDX-License-Identifier: Apache-2.0
"""Writes the zip files that scripts/zip.test.js reads.

Run with: python3 -I fork/package/tools/make-zip-fixtures.py <output folder>

Python's zipfile is an independent zip implementation, so the reader is
tested against archives it did not make itself. zip.test.js runs this into
a temporary folder each time. The archives are made fresh rather than
committed, because a binary file in the repository cannot be audited, but
this script can.
"""

import os
import sys
import zipfile

# A fixed timestamp makes the files the same, byte for byte, on every run.
DATE = (2026, 1, 1, 0, 0, 0)


def add(archive, name, data, mode=0o644, method=zipfile.ZIP_DEFLATED):
    info = zipfile.ZipInfo(name, DATE)
    info.compress_type = method
    info.create_system = 3  # Unix, so the mode is stored
    info.external_attr = (0o100000 | mode) << 16
    archive.writestr(info, data)


def main():
    if len(sys.argv) != 2:
        sys.exit(f'usage: {sys.argv[0]} <output folder>')
    out = sys.argv[1]
    os.makedirs(out, exist_ok=True)

    with zipfile.ZipFile(os.path.join(out, 'basic.zip'), 'w') as archive:
        add(archive, 'pkg/stored.txt', b'stored text\n', method=zipfile.ZIP_STORED)
        add(archive, 'pkg/deflated.txt', b'deflated text ' * 200)
        add(archive, 'pkg/bin/tool', b'#!/bin/sh\necho tool\n', mode=0o755)
        add(archive, 'pkg/empty.txt', b'')
        archive.comment = b'an archive comment, which sits after the end record'

    # A real zip64 archive is over 4 GiB or 65,535 entries. zipfile reads its
    # limits from module constants at write time, so lowering them makes it
    # write every zip64 structure (local and central extra fields, the zip64
    # end record and its locator) into a small file.
    limits = (zipfile.ZIP64_LIMIT, zipfile.ZIP_FILECOUNT_LIMIT)
    zipfile.ZIP64_LIMIT, zipfile.ZIP_FILECOUNT_LIMIT = 16, 1
    try:
        with zipfile.ZipFile(os.path.join(out, 'zip64.zip'), 'w') as archive:
            for name in ('big/one.txt', 'big/two.txt'):
                add(archive, name, name.encode() * 100)
    finally:
        zipfile.ZIP64_LIMIT, zipfile.ZIP_FILECOUNT_LIMIT = limits

    with zipfile.ZipFile(os.path.join(out, 'unsafe.zip'), 'w') as archive:
        add(archive, '../escape.txt', b'should never be written\n')


if __name__ == '__main__':
    main()
