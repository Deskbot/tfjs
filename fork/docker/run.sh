#!/usr/bin/env bash
# SPDX-License-Identifier: Apache-2.0
#
# Runs a command in the fork's build container, with the repository mounted
# at /work.
#
# Usage: fork/docker/run.sh <command> [args...]
#
# The image is rebuilt first (a quick no-op when the Dockerfile has not
# changed). The command runs as the host user so that build output in the
# repository is not owned by root.
set -euo pipefail

if [[ $# -eq 0 ]]; then
  echo "usage: $0 <command> [args...]" >&2
  exit 2
fi

script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
repo_root="$(git -C "${script_dir}" rev-parse --show-toplevel)"
image="bridge-for-tensorflow-to-node-build"
cache_volume="bridge-for-tensorflow-to-node-home"

# --quiet: the build is a no-op on most runs, and its progress output would
# bury the output of the command itself. Errors are still shown.
docker build --quiet --tag "${image}" "${script_dir}" >/dev/null

# Use an interactive terminal only when there is one, so the script also
# works from other scripts and CI.
tty_flags=()
if [[ -t 0 && -t 1 ]]; then
  tty_flags=(--interactive --tty)
fi

exec docker run --rm "${tty_flags[@]}" \
  --user "$(id -u):$(id -g)" \
  --volume "${repo_root}:/work" \
  --volume "${cache_volume}:/home/builder" \
  --workdir /work \
  "${image}" "$@"
