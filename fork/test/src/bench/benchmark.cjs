// SPDX-License-Identifier: Apache-2.0
'use strict';

/**
 * The benchmark process. The harness runs it on the host with the current
 * directory set to a built package's source folder, and ts-node preloaded
 * so that the package's TypeScript sources can be loaded directly (the
 * same way the test suite loads them).
 *
 * It measures, for the network in network.cjs:
 *  - inference throughput at batch 256 and 1024 (positions per second);
 *  - the time of one training step at batch 256;
 * and then checks that the backend's predictions match tfjs's pure
 * JavaScript CPU backend for the same weights. A fast backend that gives
 * wrong answers is worthless, so the check is part of the benchmark.
 *
 * It writes one JSON object to the file named by HARNESS_BENCH_OUTPUT.
 *
 * Each timed iteration reads its results back (`await data()`), so the
 * time covers the whole round trip, as a caller would see it.
 */

const fs = require('node:fs');
const path = require('node:path');

const {describeTestProcess} = require('../process_facts.cjs');
const {MOVES, PLANES, boardInput, buildNetwork} = require('./network.cjs');
const {maxAbsDifference, summarise} = require('./stats.cjs');

const outputPath = process.env.HARNESS_BENCH_OUTPUT;
if (!outputPath) {
  throw new Error('HARNESS_BENCH_OUTPUT is not set. This script is run by ' +
                  'the test harness (fork/test), not on its own.');
}

/**
 * How long each measurement runs. Recorded with the results.
 *
 * `predictBatchSize` is passed to `model.predict`. tfjs's default (null
 * here) is 32: predict splits a larger input into batches of 32, runs them
 * one after another and joins the results. The baselines were measured that
 * way, so it is kept for comparison; passing the whole batch is how a GPU
 * should be used.
 */
const PLAN = Object.freeze({
  inference: [
    {batchSize: 256, predictBatchSize: null, warmUp: 3, iterations: 20},
    {batchSize: 1024, predictBatchSize: null, warmUp: 3, iterations: 20},
    {batchSize: 256, predictBatchSize: 256, warmUp: 3, iterations: 20},
    {batchSize: 1024, predictBatchSize: 1024, warmUp: 3, iterations: 20},
  ],
  // More warm-up than inference: the first steps on a GPU include cuDNN's
  // choice of convolution algorithms for the backward pass.
  training: {batchSize: 256, warmUp: 3, iterations: 10},
  // Small, because the pure JavaScript backend is slow.
  check: {batchSize: 32},
});

/** Largest difference allowed between this backend and the JS CPU backend. */
const CHECK_TOLERANCE = 1e-4;

/** Runs `step` `warmUp` times untimed, then `iterations` times, timing each. */
async function timeIterations({warmUp, iterations}, step) {
  for (let i = 0; i < warmUp; i++) await step();
  const ms = [];
  for (let i = 0; i < iterations; i++) {
    const start = performance.now();
    await step();
    ms.push(performance.now() - start);
  }
  return ms;
}

/**
 * Predicts a batch and reads both outputs back. A null `predictBatchSize`
 * leaves predict's own default.
 */
async function predict(tf, model, input, predictBatchSize = null) {
  const [policy, value] = model.predict(
      input, predictBatchSize === null ? {} : {batchSize: predictBatchSize});
  const result = {policy: await policy.data(), value: await value.data()};
  tf.dispose([policy, value]);
  return result;
}

/** Times inference at each batch size in the plan. */
async function benchmarkInference(tf, model) {
  const results = [];
  for (const plan of PLAN.inference) {
    const input = tf.tensor4d(boardInput(plan.batchSize),
                              [plan.batchSize, 9, 9, PLANES]);
    const ms = await timeIterations(
        plan, () => predict(tf, model, input, plan.predictBatchSize));
    input.dispose();
    const summary = summarise(ms);
    results.push({
      ...plan,
      ...summary,
      positionsPerSecond: Math.round(plan.batchSize / (summary.meanMs / 1000)),
    });
    console.log(`inference batch ${plan.batchSize}, predict batchSize ` +
                `${plan.predictBatchSize ?? 'default'}: ` +
                `${results.at(-1).positionsPerSecond} positions/s ` +
                `(median ${summary.medianMs} ms)`);
  }
  return results;
}

/** Times training steps on fixed targets. */
async function benchmarkTraining(tf, model) {
  const plan = PLAN.training;
  const B = plan.batchSize;
  const input = tf.tensor4d(boardInput(B), [B, 9, 9, PLANES]);
  const policyTarget =
      tf.tensor2d(new Float32Array(B * MOVES).fill(1 / MOVES), [B, MOVES]);
  const valueTarget =
      tf.tensor2d(new Float32Array(B).map((_, i) => (i % 3) - 1), [B, 1]);
  const ms = await timeIterations(
      plan, () => model.trainOnBatch(input, [policyTarget, valueTarget]));
  tf.dispose([input, policyTarget, valueTarget]);
  const summary = summarise(ms);
  console.log(`training batch ${B}: median ${summary.medianMs} ms per step`);
  return {...plan, ...summary};
}

/**
 * Compares the model's predictions with those of the same weights on the
 * pure JavaScript CPU backend. Run after training, so that the weights and
 * batch-normalisation statistics are not just their initial values.
 */
async function checkAgainstCpu(tf, model) {
  const B = PLAN.check.batchSize;
  const data = boardInput(B);
  const backendName = tf.getBackend();
  const input = tf.tensor4d(data, [B, 9, 9, PLANES]);
  const expected = await predict(tf, model, input);
  input.dispose();
  const weights = model.getWeights().map(
      weight => ({shape: weight.shape, values: weight.dataSync()}));

  await tf.setBackend('cpu');
  try {
    const cpuModel = buildNetwork(tf);
    cpuModel.setWeights(weights.map(w => tf.tensor(w.values, w.shape)));
    const cpuInput = tf.tensor4d(data, [B, 9, 9, PLANES]);
    const actual = await predict(tf, cpuModel, cpuInput);
    cpuInput.dispose();
    const policy = maxAbsDifference(expected.policy, actual.policy);
    const value = maxAbsDifference(expected.value, actual.value);
    const passed = policy <= CHECK_TOLERANCE && value <= CHECK_TOLERANCE;
    console.log(`check against the JS CPU backend: policy ${policy}, ` +
                `value ${value} (${passed ? 'pass' : 'FAIL'})`);
    return {
      batchSize: B,
      tolerance: CHECK_TOLERANCE,
      maxAbsDifference: {policy, value},
      passed,
    };
  } finally {
    await tf.setBackend(backendName);
  }
}

async function main() {
  const tf = require(path.join(process.cwd(), 'src', 'index'));
  await tf.ready();
  if (tf.getBackend() !== 'tensorflow') {
    throw new Error(`Expected the tensorflow backend, got ${tf.getBackend()}`);
  }

  const model = buildNetwork(tf);
  const inference = await benchmarkInference(tf, model);
  const training = await benchmarkTraining(tf, model);
  // Gather process facts before the check, which switches backend.
  const testProcess = describeTestProcess();
  const check = await checkAgainstCpu(tf, model);

  fs.writeFileSync(outputPath, JSON.stringify({
    plan: PLAN,
    inference,
    training,
    check,
    testProcess,
  }) + '\n');
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
