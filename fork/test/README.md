# Test harness

Runs upstream's tfjs-node test suite against a chosen source commit,
TensorFlow build, CUDA version and device, and compares two runs test by
test. Use it to check that a change to the fork behaves the same as
unmodified upstream, or to try the same build against another CUDA
version.

## Set-up

You need Node 26 and Docker. GPU runs also need the NVIDIA driver and
`nvidia-smi`.

```sh
cd fork/test
npm install
npm test        # the harness's own unit tests
```

npm blocks `core-js`'s install script. It only prints a funding message, so
leave it blocked.

## Running the suite

From the repository root:

```sh
node fork/test/src/cli.ts run --label <name> --source <git revision> \
    --package <tfjs-node|tfjs-node-gpu> --tensorflow <build> \
    --cuda <source> --device <cpu|gpu> [--grep <regex>]
```

| Option | Meaning |
|---|---|
| `--label` | Names the result files. |
| `--source` | A commit, branch or tag. Only committed code is tested, so commit first. |
| `--package` | `tfjs-node-gpu` for GPU builds, `tfjs-node` for CPU builds. |
| `--tensorflow` | `libtensorflow:gpu-2.9.1` or `libtensorflow:cpu-2.9.1`. |
| `--cuda` | Where the CUDA libraries come from: `none`, `system` (the machine's own), `dir:<folder>`, or `image:<docker image>` (copied out of an NVIDIA CUDA image, which you must `docker pull` first; use a `-devel` image so that `ptxas` is included). |
| `--device` | `gpu` or `cpu`. A GPU run fails if the GPU was not really used. |
| `--grep` | Only run tests whose names match. Useful for quick checks. |

A run takes a few minutes. It writes `fork/test/results/<label>.json` and
`<label>.log`. The results describe the machine they ran on, so they are not
committed. Keep the ones you want to compare against in `fork/.local/`.

To compare two runs:

```sh
node fork/test/src/cli.ts compare <before.json> <after.json>
```

It lists the tests that newly fail, newly pass or appear in only one run,
and exits with status 1 if any test newly fails.

For example, to record upstream's GPU package as a baseline:

```sh
docker pull nvidia/cuda:11.2.2-cudnn8-devel-ubuntu20.04
node fork/test/src/cli.ts run --label upstream-gpu --source master \
    --package tfjs-node-gpu --tensorflow libtensorflow:gpu-2.9.1 \
    --cuda image:nvidia/cuda:11.2.2-cudnn8-devel-ubuntu20.04 --device gpu
```

## Benchmarks

```sh
node fork/test/src/cli.ts bench --label <name> --source <git revision> \
    --package <package> --tensorflow <build> --cuda <source> --device <cpu|gpu>
```

The options are the same as for `run` (without `--grep`). It builds the
package the same way, then times a residual convolutional network for a
9x9 board (about 80 million multiply-adds per position):

- inference at batch 256 and 1024, both with `model.predict`'s default
  batch size (32) and with the whole batch at once;
- one training step at batch 256.

It also checks that the predictions match tfjs's pure JavaScript CPU backend
to within 1e-4, and exits with status 1 if they do not, or if a GPU run did
not use the GPU. A run takes about two minutes and writes
`fork/test/results/<label>.bench.json` and `<label>.bench.log`.

For example, the fork's package on the GPU:

```sh
node fork/test/src/cli.ts bench --label fork-gpu --source HEAD \
    --package bridge-for-tensorflow-to-node --tensorflow package \
    --cuda package --device gpu
```
