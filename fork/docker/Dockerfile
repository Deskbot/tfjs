# SPDX-License-Identifier: Apache-2.0
#
# Build environment for the fork's native addon.
#
# Based on manylinux_2_28 (AlmaLinux 8, glibc 2.28) so the compiled addon
# loads on any Linux with glibc 2.28 or later. That is new enough for the
# TensorFlow wheels (manylinux_2_27) and for official Node binaries (which
# need 2.28 from Node 24), and old enough for most users' systems. See
# fork/ARCHITECTURE.md.
#
# Pin the base image by digest (FROM ...@sha256:...) once a working build has
# been confirmed, so that rebuilds are reproducible.
FROM quay.io/pypa/manylinux_2_28_x86_64

# The Node version the addon is built and tested with. Change it here only.
ARG NODE_VERSION=26.13.1

# xz unpacks the Node tarball; the image ships gcc (gcc-toolset), make and git.
RUN dnf install -y xz && dnf clean all

# Install the official Node binary. The checksum check catches corrupted or
# truncated downloads; it does not replace pinning by digest.
RUN set -eux; \
    tarball="node-v${NODE_VERSION}-linux-x64.tar.xz"; \
    cd /tmp; \
    curl -fsSLO "https://nodejs.org/dist/v${NODE_VERSION}/${tarball}"; \
    curl -fsSLO "https://nodejs.org/dist/v${NODE_VERSION}/SHASUMS256.txt"; \
    grep " ${tarball}\$" SHASUMS256.txt | sha256sum -c -; \
    tar -xJf "${tarball}" -C /usr/local --strip-components=1 --no-same-owner; \
    rm "${tarball}" SHASUMS256.txt; \
    node --version

# node-gyp needs Python 3; manylinux keeps its interpreters under /opt/python.
ENV PYTHON=/opt/python/cp312-cp312/bin/python3
ENV PATH=/opt/python/cp312-cp312/bin:${PATH}

# run.sh runs the container as the host user, who has no home directory in
# the image. This shared home holds npm and node-gyp caches; run.sh mounts a
# named volume over it so they survive between runs.
RUN mkdir -m 1777 /home/builder
ENV HOME=/home/builder

WORKDIR /work
