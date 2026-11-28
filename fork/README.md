# The fork: developer guide

This folder holds everything this fork adds to the TensorFlow.js monorepo.
The aim is a GPU build of `tfjs-node` on a current TensorFlow and CUDA,
published to npm as `tfjs-node-gpu-continued`. See [ARCHITECTURE.md](ARCHITECTURE.md)
for how it is built, and [CHANGES.md](CHANGES.md) for the upstream files it
modifies.

Status and plans are in [ROADMAP.md](ROADMAP.md).

## Git set-up

Remotes:

- `upstream` is Google's repository (`git@github.com:tensorflow/tfjs.git`).
  Its push URL is set to `DISABLED` so nothing gets pushed there by mistake.
- `origin` is our own repository, `pi:git/tfjs`.

To set up a fresh clone the same way:

```sh
git clone pi:git/tfjs && cd tfjs
git remote add upstream git@github.com:tensorflow/tfjs.git
git remote set-url --push upstream DISABLED
```

To have the repository show up as a fork on GitHub, create it with GitHub's
Fork button (or `gh repo fork tensorflow/tfjs --clone=false`), add it as a
second remote, for example `github`, and push `fork-main` there. Pushing to
a repository created any other way will not link it to `tensorflow/tfjs`.

Branches:

- `master` mirrors `upstream/master` and never has fork commits.
- `fork-main` is `master` plus the fork's commits. Releases are tagged here.

## Staying up to date with upstream

```sh
git fetch upstream
git switch master && git merge --ff-only upstream/master
git switch fork-main && git merge master
```

Use merge, not rebase, so that the published history never gets rewritten
and each upstream sync shows up as one merge commit.

Conflicts can only happen in the upstream files listed in
[CHANGES.md](CHANGES.md), because everything else the fork adds lives under
`fork/`. To list every upstream file the fork has changed:

```sh
git diff --stat master...fork-main -- . ':(exclude)fork' ':(exclude)AGENTS.md'
```

After a sync, rebuild and run the tests (see below) before releasing.

## Building

The npm package is in [package/](package/). To build it by hand, run these
steps from the repository root. You need Node and Docker: the addon is
compiled inside a container (see below), so the host needs no compiler.
Everything the steps create is git-ignored.

1. Copy in the sources the package shares with upstream's `tfjs-node/`
   ```sh
   ./fork/package/prep.sh
   ```

2. Install the package's JavaScript dependencies, without running its own
   install script yet:

   ```sh
   (cd fork/package && npm install --ignore-scripts)
   ```

3. Run the package's install script in the container. It downloads
   TensorFlow and CUDA into `fork/package/deps/`, then compiles the addon
   into `fork/package/lib/`, exactly as it does on a user's machine:

   ```sh
   fork/docker/run.sh bash -c \
       'cd fork/package && TFJS_NODE_GPU_CONTINUED_CACHE=/work/fork/.cache/wheels npm run install'
   ```

   The first build downloads 3.1 GiB of wheels into `fork/.cache/wheels/`;
   later builds reuse them.

4. Compile the TypeScript into `fork/package/dist/`:

   ```sh
   (cd fork/package && npx -p typescript@5.9.3 tsc --sourceMap false --noCheck &&
       mkdir -p dist/proto && cp src/proto/api_pb.js dist/proto/)
   ```

To check the result, this should print `true` on a machine with an NVIDIA
GPU:

```sh
node -e "const tf = require('./fork/package'); console.log(tf.backend().isUsingGpuDevice)"
```

The test harness (see below) does steps 1 to 3 by itself for every run, in
a fresh copy of a chosen commit, so you only need these steps to try the
package directly.

### The build container

`fork/docker/run.sh` runs any command in the container:

```sh
fork/docker/run.sh <command> [arguments...]    # e.g. fork/docker/run.sh node --version
```

- The repository is mounted at `/work`, and the command starts there, so
  give paths relative to the repository root. Files outside the repository
  are not visible.
- The command runs as your user, so files it creates belong to you.
- The container's home folder is kept in a Docker volume, so npm's and
  node-gyp's caches survive between runs.
- To run several commands, wrap them in `bash -c '...'`. Otherwise your own
  shell runs everything after `&&` on the host.
- `fork/docker/run.sh bash` opens a shell in the container.

The first run builds the image, which downloads a few hundred MB.

## Testing

[test/README.md](test/README.md) explains how to run upstream's test suite
against a chosen commit, TensorFlow build and CUDA version, and how to
compare the result with the baselines.
