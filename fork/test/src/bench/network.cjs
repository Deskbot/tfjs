// SPDX-License-Identifier: Apache-2.0
'use strict';

/**
 * The network the benchmark times: a residual convolutional network of the
 * AlphaZero kind, for a 9x9 board with 7 input planes.
 *
 *   input 9x9x7 -> 3x3 conv stem -> residual blocks -+-> policy head -> 81 (softmax)
 *                                                    +-> value head  -> 1 (tanh)
 *
 * It recreates, layer for layer, the "large" network of the project whose
 * measurements are the baselines in ROADMAP.md, so that results here can be
 * set against those. Every 3x3 convolution is followed by batch
 * normalisation; with 96 filters and 6 blocks that is about 80 million
 * multiply-adds per position.
 *
 * The one difference: initialisers are seeded, so every run starts from the
 * same weights. Speed does not depend on the values, but repeatable weights
 * make the output check repeatable too.
 */

/** The "large" configuration the baselines were measured with. */
const LARGE = Object.freeze({
  filters: 96,
  residualBlocks: 6,
  valueHidden: 128,
  l2: 1e-4,
  learningRate: 1e-3,
});

/** Input planes per board cell. */
const PLANES = 7;
/** Moves on the board, and so policy outputs. */
const MOVES = 81;

/**
 * Builds and compiles the network with the given tfjs namespace (whatever
 * backend is active when it is called holds the weights).
 */
function buildNetwork(tf, cfg = LARGE) {
  let seed = 1;
  const kernel = () => tf.initializers.glorotUniform({seed: seed++});
  const reg = () => tf.regularizers.l2({l2: cfg.l2});

  const conv = (x, filters, kernelSize, name) =>
      tf.layers
          .conv2d({
            filters,
            kernelSize,
            padding: 'same',
            useBias: false,
            kernelInitializer: kernel(),
            kernelRegularizer: reg(),
            name,
          })
          .apply(x);
  const batchNorm = (x, name) =>
      tf.layers.batchNormalization({name}).apply(x);
  const relu = (x, name) => tf.layers.reLU({name}).apply(x);
  const dense = (x, units, activation, name) =>
      tf.layers
          .dense({
            units,
            activation,
            kernelInitializer: kernel(),
            kernelRegularizer: reg(),
            name,
          })
          .apply(x);
  // A 3x3 convolution, batch-normalised: the basic building block.
  const conv3 = (x, name) =>
      batchNorm(conv(x, cfg.filters, 3, `${name}_conv`), `${name}_bn`);

  const input = tf.input({shape: [9, 9, PLANES], name: 'board'});
  let x = relu(conv3(input, 'stem'), 'stem_relu');

  // Each residual block computes a correction that is added to its input.
  for (let i = 0; i < cfg.residualBlocks; i++) {
    const y = relu(conv3(x, `res${i}_a`), `res${i}_a_relu`);
    const z = conv3(y, `res${i}_b`);
    x = relu(tf.layers.add({name: `res${i}_add`}).apply([x, z]),
             `res${i}_relu`);
  }

  // Policy head: 1x1 convolution to 2 planes, then a dense layer to moves.
  let p = relu(batchNorm(conv(x, 2, 1, 'policy_conv'), 'policy_bn'),
               'policy_relu');
  p = tf.layers.flatten({name: 'policy_flat'}).apply(p);
  const policy = dense(p, MOVES, 'softmax', 'policy');

  // Value head: 1x1 convolution to 2 planes, then two dense layers.
  let v = relu(batchNorm(conv(x, 2, 1, 'value_conv'), 'value_bn'),
               'value_relu');
  v = tf.layers.flatten({name: 'value_flat'}).apply(v);
  v = dense(v, cfg.valueHidden, 'relu', 'value_hidden');
  const value = dense(v, 1, 'tanh', 'value');

  const model =
      tf.model({inputs: input, outputs: [policy, value], name: 'bench_conv'});
  model.compile({
    optimizer: tf.train.adam(cfg.learningRate),
    loss: ['categoricalCrossentropy', 'meanSquaredError'],
  });
  return model;
}

/**
 * Deterministic board-like input: about 30% of cells set to 1. The same
 * formula as the baseline measurements, so the work is identical.
 */
function boardInput(batchSize) {
  return new Float32Array(batchSize * 9 * 9 * PLANES)
      .map((_, i) => (((i * 2654435761) % 1000) / 1000 > 0.7 ? 1 : 0));
}

module.exports = {LARGE, MOVES, PLANES, boardInput, buildNetwork};
