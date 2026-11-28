# bridge-for-tensorflow-to-node

TensorFlow.js for Node on an NVIDIA GPU, running on a current TensorFlow
(2.21) and CUDA (12.9) instead of the TensorFlow 2.9.1 and CUDA 11.2 of the
last release of [`@tensorflow/tfjs-node-gpu`](https://www.npmjs.com/package/@tensorflow/tfjs-node-gpu).

It is a modified version of the original package
([source](https://github.com/tensorflow/tfjs/tree/master/tfjs-node-gpu)),
with the same API. It is not made, affiliated with or endorsed by Google.
TensorFlow is a trademark of Google LLC.

## Requirements

- Linux on x86-64.
- Node 22.12 or later.
- An NVIDIA GPU of compute capability 6.0 or later, with a driver that
  supports CUDA 12.9: `nvidia-smi` should show `CUDA Version: 12.9` or
  higher. You do not need to install CUDA or cuDNN.
- A C++ compiler, `make` and Python 3, to compile the native addon. On
  Debian or Ubuntu: `sudo apt install build-essential python3`.
- About 9 GB of disk space (see below).

## Installing

```sh
npm install bridge-for-tensorflow-to-node
npm approve-scripts bridge-for-tensorflow-to-node
npm rebuild bridge-for-tensorflow-to-node
```

npm blocks packages' install scripts until you approve them, and this
package needs its install script. The script:

1. checks that the build tools are installed;
2. downloads TensorFlow and the NVIDIA CUDA libraries from PyPI, where
   Google and NVIDIA publish them, and checks each file against a pinned
   SHA-256 digest;
3. unpacks the libraries it needs into the package's `deps/` folder (about
   5.3 GB);
4. compiles the native addon.

The downloads (about 3.2 GB) are cached in
`~/.cache/bridge-for-tensorflow-to-node`, so reinstalling does not download
them again. The libraries are downloaded from their publishers rather than
shipped in this package, and are used under their own licences, including
NVIDIA's.

Settings, as environment variables during the install:

| Variable | Effect |
|---|---|
| `BRIDGE_TF_CACHE` | Where to cache the downloads. |
| `BRIDGE_TF_CUDA=system` | Use a CUDA 12 already installed on the machine instead of downloading one (not yet tested). |

## Using it

Import it wherever you would import the original:

```js
const tf = require('bridge-for-tensorflow-to-node');
```

The API is the original's, so its
[documentation](https://github.com/tensorflow/tfjs/blob/master/tfjs-node/README.md)
and the [TensorFlow.js API reference](https://js.tensorflow.org/api/latest/)
apply.

To check that the GPU is in use:

```js
console.log(tf.backend().isUsingGpuDevice);   // true
```

On a GPU, give `model.predict` the whole batch at once. By default it
splits its input into batches of 32 and runs them one after another, which
makes inference about 4 times slower:

```js
model.predict(input, {batchSize: input.shape[0]});
```

## Differences from @tensorflow/tfjs-node-gpu

- TensorFlow 2.21 and CUDA 12.9 / cuDNN 9, downloaded at install time,
  instead of TensorFlow 2.9.1 with a CUDA 11.2 and cuDNN 8.1 you had to
  install yourself.
- No `LD_LIBRARY_PATH` set-up: the addon finds the libraries itself.
- Works on current Node versions.
- Linux x86-64 only.
- The addon is compiled on your machine; there are no prebuilt binaries.
- ReLU gradients are faster on the GPU (training is about 20% faster).
- Some TensorFlow error messages are worded differently.

## Licence

Apache 2.0, like the original. See `LICENSE` and `NOTICE`.
