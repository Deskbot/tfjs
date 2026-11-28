# SPDX-License-Identifier: Apache-2.0
#
# Builds the Node addon against the TensorFlow C library that scripts/deps.js
# unpacks from the PyPI wheel. Based on tfjs-node/binding.gyp, which links
# Google's libtensorflow tarballs instead. Linux only.
{
  'variables': {
    'tensorflow_dir': '<(module_root_dir)/deps/tensorflow',
  },
  'targets': [{
    'target_name': 'tfjs_binding',
    'sources': [
      'binding/tfjs_backend.cc',
      'binding/tfjs_binding.cc',
    ],
    'include_dirs': ['<(tensorflow_dir)/include'],
    'cflags_cc': ['-std=c++17'],
    'library_dirs': ['<(tensorflow_dir)'],
    'libraries': [
      # The wheel ships only the versioned names (no libtensorflow_cc.so
      # symlink), so ask the linker for the exact file.
      '-l:libtensorflow_cc.so.2',
      '-l:libtensorflow_framework.so.2',
      # Find TensorFlow relative to the addon (lib/napi-v<N>/), so that no
      # LD_LIBRARY_PATH is needed. The backslash stops make's shell from
      # expanding $ORIGIN; the doubled backslash keeps Python, which parses
      # this file, from warning about an unknown escape.
      '-Wl,-rpath,\\$$ORIGIN/../../deps/tensorflow',
      # Load cuSOLVER with the addon, because TensorFlow cannot find it
      # itself; see scripts/gyp-cuda-links.js. The rpath is harmless when
      # the folder does not exist (TFJS_NODE_GPU_CONTINUED_CUDA=system).
      '<!@(node scripts/gyp-cuda-links.js)',
      '-Wl,-rpath,\\$$ORIGIN/../../deps/nvidia/cusolver/lib',
    ],
  }, {
    'target_name': 'action_after_build',
    'type': 'none',
    'dependencies': ['<(module_name)'],
    'copies': [{
      'files': ['<(PRODUCT_DIR)/<(module_name).node'],
      'destination': '<(module_path)',
    }],
  }],
  'defines': ['NAPI_VERSION=<(napi_build_version)'],
}
