# The fork: developer guide

This folder holds everything this fork adds to the TensorFlow.js monorepo.
The aim is a GPU build of `tfjs-node` on a current TensorFlow and CUDA,
published to npm as `bridge-for-tensorflow-to-node`. See [ARCHITECTURE.md](ARCHITECTURE.md)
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

The addon compiles inside a container (`fork/docker/`), so the host needs
only Docker:

```sh
fork/docker/run.sh <command>     # e.g. fork/docker/run.sh node --version
```

The first run builds the image, which downloads a few hundred MB.

## Testing

[test/README.md](test/README.md) explains how to run upstream's test suite
against a chosen commit, TensorFlow build and CUDA version, and how to
compare the result with the baselines.
