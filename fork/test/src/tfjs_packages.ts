// SPDX-License-Identifier: Apache-2.0
//
// Makes the published @tensorflow packages usable by upstream's test runner.
//
// Upstream's run_tests.ts imports individual files of tfjs-core
// (dist/jasmine_util, dist/tests, dist/register_all_gradients, ...) with
// require(). In the monorepo those files are CommonJS, built by Bazel. The
// published @tensorflow/tfjs-core 4.22.0 ships them as ES modules instead,
// next to a single-file CommonJS bundle (dist/tf-core.node.js) that its
// package.json points at. Loading both would give two separate copies of
// tfjs-core, and the specs would run against the one with no TensorFlow
// backend registered.
//
// So the harness makes a copy of the @tensorflow packages with tfjs-core's
// individual files converted to CommonJS by TypeScript, and its "main" set to
// dist/index.js. Everything (the other packages' bundles, tfjs-node, the
// specs) then loads the same single copy of tfjs-core, as in the monorepo.
// The conversion only changes module syntax; it runs the published 4.22.0
// code, which is what the fork's users get.

import {existsSync} from 'node:fs';
import {cp, readdir, readFile, rename, rm, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {createRequire} from 'node:module';

import {harnessDir, workRoot} from './paths.ts';

const require = createRequire(import.meta.url);
const ts = require('typescript') as typeof import('typescript');

/**
 * Where the converted packages go. Under workRoot, which is an ancestor of
 * every run's source folder, so Node finds them before the originals in
 * fork/test/node_modules. They depend on nothing outside @tensorflow that
 * is not found further up, in fork/test/node_modules.
 */
export const convertedModulesDir = path.join(workRoot, 'node_modules');

/** Bundles in tfjs-core's dist/ that are already in their final format. */
function isPrebuiltBundle(fileName: string): boolean {
  return fileName.startsWith('tf-core.');
}

/**
 * How the files are converted. ES5 with downlevelIteration is what upstream
 * uses for both tfjs-core's published CommonJS bundle
 * (tools/downlevel_to_es5_plugin.ts) and the per-file CommonJS its tests
 * load (devmode_target in tools/defaults.bzl). It matters: tfjs-node is
 * compiled to ES5, and an ES5 class cannot extend a native ES2015 class such
 * as KernelBackend.
 */
const COMPILER_OPTIONS = {
  module: ts.ModuleKind.CommonJS,
  target: ts.ScriptTarget.ES5,
  downlevelIteration: true,
  // Lets `import x from 'cjs-package'` find module.exports, as bundlers do.
  esModuleInterop: true,
  allowJs: true,
};

/** Converts one ES module's source to CommonJS. */
export function toCommonJs(source: string, fileName: string): string {
  return ts.transpileModule(source, {fileName, compilerOptions: COMPILER_OPTIONS})
      .outputText;
}

/** Converts every individual ES module under `dir` in place. */
async function convertTree(dir: string, isTopLevel: boolean): Promise<number> {
  let count = 0;
  for (const entry of await readdir(dir, {withFileTypes: true})) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      count += await convertTree(file, false);
    } else if (entry.name.endsWith('.js') &&
               !(isTopLevel && isPrebuiltBundle(entry.name))) {
      await writeFile(file, toCommonJs(await readFile(file, 'utf8'), file));
      count++;
    }
  }
  return count;
}

/**
 * Creates the converted copy of the @tensorflow packages, unless an
 * up-to-date one exists. "Up to date" means made from the same
 * package-lock.json (which pins every package version) with the same
 * compiler options.
 */
export async function prepareTfjsPackages(): Promise<void> {
  const stamp = JSON.stringify(COMPILER_OPTIONS) + '\n' +
      await readFile(path.join(harnessDir, 'package-lock.json'), 'utf8');
  const stampPath = path.join(convertedModulesDir, '.conversion-stamp');
  if (existsSync(stampPath) && await readFile(stampPath, 'utf8') === stamp) {
    return;
  }

  console.log('Converting @tensorflow/tfjs-core to CommonJS for the tests');
  // Build next to the final location and rename, so that an interrupted
  // conversion is never mistaken for a finished one.
  const partial = `${convertedModulesDir}.part`;
  await rm(partial, {recursive: true, force: true});
  await cp(path.join(harnessDir, 'node_modules', '@tensorflow'),
           path.join(partial, '@tensorflow'), {recursive: true});

  const coreDir = path.join(partial, '@tensorflow', 'tfjs-core');
  const converted = await convertTree(path.join(coreDir, 'dist'), true);
  const pkgPath = path.join(coreDir, 'package.json');
  const pkg = JSON.parse(await readFile(pkgPath, 'utf8'));
  if (pkg.main !== 'dist/tf-core.node.js') {
    throw new Error(`Expected tfjs-core's main to be dist/tf-core.node.js, ` +
                    `found ${pkg.main}; the conversion needs reviewing`);
  }
  pkg.main = 'dist/index.js';
  await writeFile(pkgPath, JSON.stringify(pkg, null, 2) + '\n');
  await writeFile(path.join(partial, '.conversion-stamp'), stamp);

  await rm(convertedModulesDir, {recursive: true, force: true});
  await rename(partial, convertedModulesDir);
  console.log(`Converted ${converted} files`);
}
