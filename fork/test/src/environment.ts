// SPDX-License-Identifier: Apache-2.0
//
// Facts about the host that a result needs, so that two results can be told
// apart (and a difference explained) long after the runs.

import os from 'node:os';

import {capture} from './process.ts';

export interface GpuInfo {
  name: string;
  driverVersion: string;
  computeCapability: string;
  memoryMiB: number;
}

export interface HostFacts {
  node: string;
  napi: string;
  kernel: string;
  /** null when nvidia-smi is missing or fails, with the reason in gpuError. */
  gpus: GpuInfo[] | null;
  gpuError?: string;
}

/** Parses `nvidia-smi --query-gpu=name,driver_version,compute_cap,memory.total
 * --format=csv,noheader,nounits` output. */
export function parseGpuQuery(output: string): GpuInfo[] {
  return output.trim().split('\n').map(line => {
    const fields = line.split(',').map(field => field.trim());
    if (fields.length !== 4) {
      throw new Error(`Unexpected nvidia-smi line: "${line}"`);
    }
    const [name, driverVersion, computeCapability, memory] = fields;
    return {name, driverVersion, computeCapability, memoryMiB: Number(memory)};
  });
}

/** Gathers the host facts. A machine without nvidia-smi is not an error
 * here: CPU runs are valid there. */
export function describeHost(): HostFacts {
  const facts: HostFacts = {
    node: process.version,
    napi: process.versions.napi,
    kernel: os.release(),
    gpus: null,
  };
  try {
    facts.gpus = parseGpuQuery(capture('nvidia-smi', [
      '--query-gpu=name,driver_version,compute_cap,memory.total',
      '--format=csv,noheader,nounits',
    ]));
  } catch (error) {
    facts.gpuError = (error as Error).message;
  }
  return facts;
}
