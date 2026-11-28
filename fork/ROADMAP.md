# Roadmap

The phases of moving `tfjs-node-gpu` from TensorFlow 2.9.1 to a current
TensorFlow, published as `tfjs-node-gpu-continued`. Keep this file up
to date as phases finish or plans change.

The rule that orders the phases: **the test harness and a baseline come
before any change to source code**, so that every later change can be
compared, test by test, with how upstream behaves.

## Phase 0: feasibility (done, 2026-11-22)

Can the TensorFlow C library be taken from the PyPI wheel? **Yes**, for
TensorFlow 2.21.0. Details are in [ARCHITECTURE.md](ARCHITECTURE.md#tensorflow-and-cuda-libraries).

## Phase 1: test harness and baselines (done, 2026-11-22)

Built: [test/](test/README.md). It runs upstream's whole suite (tfjs-node's
specs plus all of tfjs-core's, about 4,400) against any combination of:

- **tfjs-node source**: any git commit, exported with `git archive`, so
  "unmodified upstream" is a commit hash, not a working copy that can drift;
- **TensorFlow build**: pinned by SHA-256;
- **CUDA source**: `none`, `system` (whatever the machine has), `dir:` (a
  folder of libraries) or `image:` (libraries copied out of an NVIDIA CUDA
  container image, for versions that are not on PyPI);
- **device**: CPU or GPU, with the GPU run failing if the GPU was not
  really used.

Each run records every spec's outcome, the commit, and the TensorFlow,
CUDA and cuDNN libraries actually loaded, with their versions. `compare`
lists specs that newly fail, newly pass, or appear in only one run.

The baseline that matters is unmodified upstream `tfjs-node-gpu` with
TensorFlow 2.9.1, CUDA 11.2 and cuDNN 8.1 (the versions upstream supports),
including `ptxas`, on Node 26. Results depend on the machine, so baselines
are kept locally (`fork/.local/`) rather than committed. Record your own
with the example in [test/README.md](test/README.md).

## Phase 2: move to the new library (done, 2026-11-22)

`fork/package/` builds against TensorFlow 2.21.0 from the PyPI wheel, with
the newest CUDA 12 and cuDNN 9 wheels its `and-cuda` extra allows (pinned
in `scripts/deps-lock.json`). On the GPU it passes the same tests as
upstream's tfjs-node-gpu on TensorFlow 2.9.1, apart from one spec that
checks the wording of a TensorFlow error (see
[ARCHITECTURE.md](ARCHITECTURE.md#accepted-differences-from-upstream)).

What it took, beyond the package itself:

- The binding compiled against TensorFlow 2.21's C API unchanged.
- TensorFlow could not find cuSOLVER in pip's layout, so it skipped the GPU.
  The addon now links cuSOLVER (`scripts/gyp-cuda-links.js`).
- Two small fixes in `tfjs-node/src/nodejs_kernel_backend.ts` (see
  [CHANGES.md](CHANGES.md)): GPU-only kernel features no longer depend on
  the package name, and histogram summaries no longer concatenate scalars.

Tested after phase 3: a packed tarball installed into an empty project,
with `scripts/install.js` run by hand with npm's own node-gyp, compiled on
the host and ran on the GPU with a plain `require`.

Not yet tested:

- the install script run by npm itself, after the user approves it;
- `TFJS_NODE_GPU_CONTINUED_CUDA=system`, with a CUDA 12 installed on the machine;
- the package on a machine without a GPU.

## Phase 3: benchmarks (done, 2026-11-22)

Built: `bench` in the [test harness](test/README.md#benchmarks). It times
inference and training of the network the handoff brief's baselines were
measured with, and checks the outputs against tfjs's JavaScript CPU
backend. Results describe the machine, so they are kept locally.

Findings (details in [ARCHITECTURE.md](ARCHITECTURE.md#performance-findings)):

- The fork's outputs match the CPU backend to within 1e-6.
- It is as fast as upstream's tfjs-node-gpu on TensorFlow 2.9.1 and CUDA
  11.2. On the GPU it trains about 3 times faster than on the CPU.
- Inference is about 4 times faster again when `model.predict` is given the
  whole batch (`{batchSize}`) instead of its default of 32.
- tfjs-node's `Step` kernel, used by ReLU gradients, uploaded an array
  from JavaScript on every call; fixing it made a GPU training step about
  20% faster. What remains is tfjs's op-by-op dispatch, not GPU arithmetic.

## Phase 4: packaging and release

- Decide: CPU-only variant too or not; Linux x64 only or more platforms;
  whether the install downloads CUDA or can use a system copy.
- npm `README.md`: approving the install script, disk space, supported
  drivers and GPUs, differences from upstream, NVIDIA licence terms.
- Prebuilt addon binaries, so users do not need a compiler.
- Publish (only with the human's approval).

## Ongoing: keeping up

- Merge upstream (see [README.md](README.md#staying-up-to-date-with-upstream))
  and rerun the harness.
- A new TensorFlow release should be a version bump plus a harness run.
- Rerun the harness when new CUDA wheels appear (`pypi` provider) to catch
  CUDA updates that break things.
