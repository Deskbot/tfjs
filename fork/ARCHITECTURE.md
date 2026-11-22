# Architecture of the fork

Notes on how the fork is put together and why. Read this before changing
anything under `fork/` or any upstream file.

## Goals that shape the design

1. **Easy upstream merges.** Upstream (`tensorflow/tfjs`) still gets
   occasional commits. We must be able to merge them without
   re-applying our work by hand.
2. **A separate npm package.** The fork publishes as `bridge-for-tensorflow-to-node`
   (a "for TensorFlow" name, because TensorFlow is a Google trademark), and
   must never collide with `@tensorflow/tfjs-node-gpu`.
3. **Apache 2.0 compliance.** Keep the licence and notices, mark modified
   files, and do not redistribute third-party binaries.
4. **Reproducible native builds.** The addon builds in a container against a
   known toolchain and an old glibc.

## Overlay, not patches

Fork-only material lives under `fork/`. Upstream has no such folder, so
merges never conflict there. Changes to upstream files are edited in place
and committed normally; git's three-way merge then handles upstream
changes to the same files.

We decided against keeping fork changes as `.patch` files applied at build
time. A patch fails as soon as upstream changes its context lines, and git
cannot help resolve it. In-place edits recorded in
[CHANGES.md](CHANGES.md) get git's full merge support.

Which changes go where:

| Kind of change | Where it goes |
|---|---|
| Fix to shared source that upstream could take (C API updates, Node API fixes) | edit in place under `tfjs-node/`, record in CHANGES.md |
| Choice of TensorFlow/CUDA version, download source, install logic | `fork/` |
| Package name, version, npm metadata | `fork/` |
| Build container | `fork/docker/` |

## How the package is assembled (planned, phase 2)

Upstream's `tfjs-node-gpu` is not a separate code base: its `prep-gpu.sh`
copies `src/`, `binding/`, `scripts/` and `binding.gyp` from `tfjs-node`
into the package folder before building. The fork's package will work the
same way. It will copy `src/` and `binding/` from `tfjs-node`, and keep its
own install script and `binding.gyp` under `fork/`, because those are the
parts that change with the library source. The copied files are
git-ignored.

The package name will be set in one place, the fork package's
`package.json`.

## TensorFlow and CUDA libraries

Google stopped publishing `libtensorflow` tarballs after 2.18. The library
comes instead from the PyPI `tensorflow` wheel (a zip). The install script
extracts the shared libraries and C headers from it, plus the NVIDIA CUDA
and cuDNN wheels listed in its `and-cuda` extra.

Phase 0 checked this for TensorFlow 2.21.0
(`tensorflow-2.21.0-cp310-cp310-manylinux_2_27_x86_64.whl`) on 2026-11-22:

- **Libraries.** `tensorflow/libtensorflow_cc.so.2` (1,045 MiB) and
  `tensorflow/libtensorflow_framework.so.2` (155 MiB), x86-64 ELF, needing at
  most glibc 2.27. Wheels for other CPython versions should hold the same
  libraries; the Python bindings are separate files.
- **Symbols.** All 55 C and eager C API functions the binding calls are
  exported, from `libtensorflow_cc.so.2` with the symbol version
  `@@tensorflow`. To check after an upgrade: list the `TF_`/`TFE_` names
  followed by `(` in `tfjs-node/binding/`, and compare them with
  `nm -D --defined-only`, removing the `@...` suffix.
- **Headers.** `tensorflow/include/tensorflow/c/c_api.h`,
  `tensorflow/c/eager/c_api.h` and their includes ship in the wheel. The
  unmodified binding compiles against them (`g++ -std=c++17 -fsyntax-only`)
  with no errors.
- **CUDA.** Neither library links CUDA directly (no `NEEDED` entries);
  TensorFlow opens CUDA with `dlopen`. Their `RUNPATH`s list pip's layout,
  `$ORIGIN/../nvidia/<library>/lib` (cublas, cudnn, cufft, cusparse,
  cusolver, cuda_runtime, cuda_cupti, nccl, nvshmem). If `deps/` copies that
  layout (`deps/tensorflow/` next to `deps/nvidia/`), TensorFlow finds CUDA
  without `LD_LIBRARY_PATH`. The addon itself only needs an rpath to
  `deps/tensorflow/`.
- **Versions.** `and-cuda` requires CUDA 12.5 or later (below 13) and cuDNN
  9.3 or later (below 10), all as `nvidia-*-cu12` wheels.
- **GPU architectures.** The CUDA kernels contain SASS (compiled GPU code) for
  sm_60, 70, 80, 89 and 90, plus PTX for sm_90. A compute capability 7.5 GPU
  (Turing) runs the sm_70 code, because SASS runs on any GPU with the same
  major version and an equal or higher minor version. These were read from the `.nv_fatbin` section's entry headers;
  `strings` finds only sm_90 because most entries are compressed.

If a future wheel stops exporting the C API, the fallback is the last
prebuilt tarball, `libtensorflow-gpu-linux-x86_64-2.18.0.tar.gz`.

## Build container

`fork/docker/Dockerfile` is based on `manylinux_2_28` (glibc 2.28):

- It must not be older than the wheel's glibc 2.27.
- It must be older than users' systems, so that the addon loads on them.
- Official Node binaries from Node 24 onwards need glibc 2.28.

Node is installed from the official tarball and its checksum is checked.
`run.sh` runs commands as the host user with the repository mounted, so
build output is not owned by root.

## Test harness (fork/test/)

How to use it is in [test/README.md](test/README.md). How it works:

1. `git archive` exports the package at the given commit into
   `fork/test/.work/<label>/`, so a result always describes a commit, never
   a working copy. For `tfjs-node-gpu`, the export includes `tfjs-node/` and
   runs upstream's own `tfjs-node-gpu/prep-gpu.sh`. This matters because
   tfjs-node turns on GPU-only behaviour when its package.json name is
   `@tensorflow/tfjs-node-gpu` (`NodeJSKernelBackend.isGPUPackage`), not when
   it finds a GPU.
2. The TensorFlow archive is downloaded once into `fork/.cache/`, checked
   against the SHA-256 pinned in `src/tensorflow.ts`, and unpacked into the
   export's `deps/`. Google publishes no digests for libtensorflow
   tarballs. The pinned ones came from the first download, after checking
   the MD5 that Google's storage reports (the `x-goog-hash` header).
3. The CUDA source is prepared. `image:` copies the shared libraries (not the
   gigabytes of static ones) and, from `-devel` images, `bin/` and `nvvm/`
   out of an NVIDIA image into `fork/.cache/cuda-images/`. The container only
   runs `cp` and needs no GPU. For the test process, the libraries go on
   `LD_LIBRARY_PATH`, `bin/` on `PATH` and the folder itself in
   `XLA_FLAGS=--xla_gpu_cuda_data_dir`. A manifest records the image ID and
   a layout version: a re-pulled tag that changed is an error, and an old
   layout is re-extracted.
4. The addon is compiled with `node-gyp` in the build container, with the
   variables node-pre-gyp would pass (`module_name`, `module_path`,
   `napi_build_version`). The N-API version is chosen the way node-pre-gyp
   chooses it when loading, so the two agree.
5. The tests run on the host, so that they can use the GPU, with upstream's
   own command: `ts-node --transpile-only -P tsconfig.test.json
   src/run_tests.ts`. Upstream also passes `--skip-ignore`, which it needed
   for the monorepo's linked packages; ours are already in their final form.
   `src/reporter.cjs` is preloaded (`--require`) and wraps Jasmine's
   `execute` to add a reporter, so upstream's spec list and ignore list are
   used unchanged. It appends one JSON line per spec as it goes, so a crash
   in native code still leaves the specs before it. At the end it records:
   - the TensorFlow version;
   - `isUsingGpuDevice()`;
   - the CUDA, cuDNN and TensorFlow libraries mapped into the process (from
     `/proc/self/maps`, with symlinks resolved so the names carry versions);
   - the process's GPU memory use from `nvidia-smi`.
6. Paths inside the repository are written as `<repo>/...` in results.

### Why tfjs-core is converted

Upstream's `run_tests.ts` `require()`s individual tfjs-core files
(`dist/jasmine_util`, `dist/tests`, ...). In the monorepo those are CommonJS,
built by Bazel. The published `@tensorflow/tfjs-core` 4.22.0 ships them as
ES modules, next to a CommonJS bundle (`dist/tf-core.node.js`) that `main`
points at. Loading both would give two copies of tfjs-core, and the specs
would run against the one with no TensorFlow backend.

`src/tfjs_packages.ts` therefore copies the `@tensorflow` packages to
`fork/test/.work/node_modules/` (an ancestor of every export, so Node finds
it first). It converts tfjs-core's individual files with TypeScript's
`transpileModule` and points `main` at `dist/index.js`. The settings are ES5,
CommonJS and `downlevelIteration`, the same as upstream's bundle
(`tools/downlevel_to_es5_plugin.ts`) and its per-file CommonJS output
(`devmode_target` in `tools/defaults.bzl`). ES5 is required: tfjs-node
compiles to ES5, and an ES5 class cannot extend a native ES2015 class such
as `KernelBackend`.

### TypeScript version

The harness pins TypeScript 5.9 because TypeScript 7 no longer supports
upstream's `target: es5`.

### Known noise in test logs

- `SyntaxWarning: invalid escape sequence '\$'` comes from gyp reading
  upstream's `binding.gyp` with Python 3.12. It is harmless.
- Some GPU kernels (float `mod`, for one) are compiled on first use. That
  needs `ptxas`, found on `PATH`, and CUDA's `nvvm/libdevice`, which
  TensorFlow 2.9 looks for only in `/usr/local/cuda` and
  `/usr/local/cuda-11.2` unless `XLA_FLAGS=--xla_gpu_cuda_data_dir` names
  another folder. Without them it logs `Couldn't invoke ptxas` or `Can't find
  libdevice directory` and the op fails with `JIT compilation failed`. With
  `-runtime` images, or on a machine whose CUDA toolkit is elsewhere,
  upstream's 16 float `mod` specs fail on the GPU for this reason alone.

## Licensing

- The root `LICENSE` (Apache 2.0) and every file's licence header are kept.
- Every modified upstream file has a one-line notice saying it was modified,
  and is listed in CHANGES.md (licence section 4b).
- `fork/NOTICE` ships in the npm package and says what the package is
  derived from.
- TensorFlow and NVIDIA binaries are downloaded on the user's machine at
  install time and are never bundled. NVIDIA's libraries come under NVIDIA's
  own licence terms, which the package README must point to.
