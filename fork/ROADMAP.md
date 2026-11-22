# Roadmap

The phases of moving `tfjs-node-gpu` from TensorFlow 2.9.1 to a current
TensorFlow, published as `bridge-for-tensorflow-to-node`. Keep this file up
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

## Phase 2: move to the new library

- The fork's package folder, install script and `binding.gyp`: unpack the
  TensorFlow and NVIDIA wheels into pip's layout under `deps/` and link the
  addon against `libtensorflow_cc.so.2`.
- Give the harness the same sources: a `wheel:` TensorFlow build and a
  `pypi` CUDA source. `pypi` means the newest NVIDIA wheels that the
  TensorFlow version's `and-cuda` requirements allow, checked against PyPI's
  SHA-256 digests (CUDA 12.9 and cuDNN 9.28 for TensorFlow 2.21 today, a
  2.6 GiB download).
- Fix whatever breaks between TensorFlow 2.9 and 2.21, recording each
  upstream file change in [CHANGES.md](CHANGES.md).
- `NodeJSKernelBackend.isGPUPackage` is true only when the package name is
  `@tensorflow/tfjs-node-gpu`, and it turns on GPU-only behaviour (for
  example 3D convolutions with depth dilation). Under the fork's package name
  it would be false, so this check has to change, ideally to something that
  doesn't depend on the name.
- Run the harness: TensorFlow 2.21 on CPU and on GPU with `pypi` CUDA, then
  compare with the baselines. Every difference either gets fixed or gets an
  explanation recorded next to the ignore list.

## Phase 3: benchmarks

Measure inference and training speed against the baselines in the handoff
brief (tfjs-node 4.22 on the CPU, and tfjs-backend-webgpu). Check that
results match the CPU backend to within floating-point tolerance.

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
