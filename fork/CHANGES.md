# Changes to upstream files

The Apache License 2.0, section 4(b), requires modified files to carry a
prominent notice saying they were changed. This fork meets that in two
ways:

1. Each modified upstream file gets this line directly after its existing
   licence header, in the file's comment syntax:

   ```
   Modified for bridge-for-tensorflow-to-node; see fork/CHANGES.md.
   ```

   Putting it after the header keeps it away from the code, which makes
   upstream merges less likely to conflict.

2. Each modified file has an entry below saying what changed and why. A
   sync with upstream should check these files first.

Files added under `fork/`, and `AGENTS.md`, are new rather than modified,
so they do not need entries.

## Modified files

None yet.

<!--
Entry format:

### tfjs-node/binding/tfjs_backend.cc
- 2026-11-22: What changed, and why it was needed.
-->
