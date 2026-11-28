# AGENTS.md

Instructions for AI agents working in this repository. Edit this file
(formatters included) only with the human's permission.

## What this repository is

A fork of the TensorFlow.js monorepo (`tensorflow/tfjs`). The fork's only
product is a GPU build of `tfjs-node`, published to npm as
`tfjs-node-gpu-continued`, that runs on a **current** TensorFlow C
library and CUDA instead of TensorFlow 2.9.1 / CUDA 11.2. The TypeScript API stays the same as upstream.

Everything else in the monorepo is upstream code we carry unchanged so that
we can keep merging from upstream.

## Layout

- `fork/` holds everything the fork owns: its documentation, the build
  container and the npm package. Start with [fork/README.md](fork/README.md)
  and [fork/ARCHITECTURE.md](fork/ARCHITECTURE.md).
- `tfjs-node/` is upstream's Node binding (C++ in `binding/`, TypeScript in
  `src/`). The fork's package copies its sources at build time, the way
  upstream's `tfjs-node-gpu` does.
- Every other top-level folder is upstream code. Leave it alone unless the
  task needs it.

## Rules for keeping up with upstream

The fork has to keep merging `upstream/master` with little effort, so:

1. **Put new things in `fork/`.** New scripts, configuration, docs and
   packaging go there, never into upstream folders.
2. **Change upstream files only when you have to**, and keep the change
   small and local. Fixes that upstream could take (for example C API
   updates in `tfjs-node/binding/`) are the right kind of change. Never
   reformat, rename or move upstream files.
3. **Record every change to an upstream file** in
   [fork/CHANGES.md](fork/CHANGES.md), and add the one-line notice described
   there to the file itself. The Apache 2.0 licence (section 4b) requires
   this.
4. Do not commit generated or copied files (the package's copied `src/`,
   `binding/`, `deps/`, build output).
5. The `master` branch mirrors upstream exactly. Fork work happens on
   `fork-main`.
6. Commit on fork-main; never push from this repo

## Licence

The code is Apache 2.0. Keep every existing licence header and the root
`LICENSE`. New files carry `SPDX-License-Identifier: Apache-2.0`. The npm
package must ship `LICENSE` and `fork/NOTICE`. Do not bundle NVIDIA or
TensorFlow binaries into anything we publish: the install script downloads
them, so we never redistribute them under their own licences.

## Building

The build runs in the Docker container in `fork/docker/` so that the
compiled addon targets an old glibc and the host needs no extra system
packages. If a build needs a system library that is missing, add it to the
`Dockerfile`; do not ask the human to install it on the host. Tests that
need the GPU may run on the host, because they need only the NVIDIA driver.

## Working with the human

- British English in code, comments and documentation.
- Code will be audited by humans: doc comments on non-trivial functions,
  comments that explain *why*.
- Throw or log on unexpected values; never quietly coerce them.
- Test names: `functionUnderTest_scenario_expectation`.
- Ask before adding, upgrading or removing a dependency, and before
  approving any package's install script.
- Ask before anything long-running: large downloads (TensorFlow wheels,
  CUDA libraries, container images) or builds that take more than a few
  minutes.
- Never run `npm audit fix --force`.
- Commit freely on `fork-main`. Never push (to `origin` or anywhere else)
  or publish to npm without explicit approval. The package name is
  `tfjs-node-gpu-continued`; do not change it without the human's say-so.
  TensorFlow is a Google trademark, so nothing we publish may suggest the
  package is Google's: keep the "not affiliated with Google" line in its
  README.
- Keep the human's personal details out of anything sent to external
  services and out of published files.
