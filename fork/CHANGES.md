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

### tfjs-node/src/nodejs_kernel_backend.ts

- 2026-11-22: `isGPUPackage` is now also true when TensorFlow is using a GPU
  (`isUsingGpuDevice`). Before, only the package name
  `@tensorflow/tfjs-node-gpu` turned on GPU-only kernel features (depth
  dilation in `conv3d` and its gradients). Under the fork's package name
  they were off, and the `conv3d dilations GPU` spec failed.
- 2026-11-22: The single-value case of the histogram summary's `buckets()`
  uses `tf.stack` instead of `tf.concat` to join three scalars. TensorFlow
  2.21's `ConcatV2` rejects scalars ("Can't concatenate scalars"), which
  broke `SummaryFileWriter.histogram` and the TensorBoard callback's
  histograms. The result is the same `[1, 3]` tensor.

<!--
Entry format:

### tfjs-node/binding/tfjs_backend.cc
- 2026-11-22: What changed, and why it was needed.
-->
