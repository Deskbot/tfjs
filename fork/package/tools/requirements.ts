// SPDX-License-Identifier: Apache-2.0
//
// The small part of Python packaging's requirement syntax (PEP 508) and
// version comparison (PEP 440) that the TensorFlow and NVIDIA wheels use.
// Anything outside that part is an error, so that a change in how they
// declare dependencies is noticed, not misread.

export interface Specifier {
  op: '==' | '!=' | '>=' | '<=' | '>' | '<' | '~=';
  version: string;
}

export interface Requirement {
  name: string;
  specifiers: Specifier[];
  /** The extra this requirement belongs to, from `; extra == "..."`. */
  extra: string | null;
}

const OPERATORS = ['==', '!=', '>=', '<=', '~=', '>', '<'] as const;

/**
 * Parses a Requires-Dist entry such as
 * `nvidia-cublas-cu12<13.0,>=12.5.3.2; extra == "and-cuda"`.
 * Markers other than a lone extra mean the requirement does not apply to
 * every Linux machine; they are reported as `extra: '<marker>'` so callers
 * ignore them, unless they mention and-cuda, which is an error.
 */
export function parseRequirement(entry: string): Requirement {
  const [requirement, marker] = entry.split(';').map(part => part.trim());
  const match = /^([A-Za-z0-9._-]+)\s*(?:\[[^\]]*\])?\s*\(?([^)]*)\)?$/.exec(requirement);
  if (!match) throw new Error(`Cannot parse requirement "${entry}"`);
  const [, name, specifierText] = match;

  const specifiers: Specifier[] = specifierText.trim() === '' ? [] :
      specifierText.split(',').map(part => {
        const text = part.trim();
        const op = OPERATORS.find(candidate => text.startsWith(candidate));
        if (op === undefined) throw new Error(`Cannot parse "${text}" in "${entry}"`);
        return {op, version: text.slice(op.length).trim()};
      });

  let extra: string | null = null;
  if (marker !== undefined) {
    const extraMatch = /^extra\s*==\s*["']([^"']+)["']$/.exec(marker);
    if (extraMatch) {
      extra = extraMatch[1];
    } else if (marker.includes('and-cuda')) {
      throw new Error(`Unsupported marker on a CUDA requirement: "${entry}"`);
    } else {
      extra = `<${marker}>`;
    }
  }
  return {name: name.toLowerCase(), specifiers, extra};
}

/**
 * Splits a release version into numbers. Returns null for pre-releases,
 * development and post releases (anything with letters), which an install
 * should never pick.
 */
export function releaseNumbers(version: string): number[] | null {
  if (!/^\d+(\.\d+)*$/.test(version)) return null;
  return version.split('.').map(Number);
}

/** Orders release versions numerically: 12.10 is newer than 12.9. */
export function compareVersions(a: string, b: string): number {
  const x = releaseNumbers(a), y = releaseNumbers(b);
  if (x === null || y === null) throw new Error(`Not a release version: ${x === null ? a : b}`);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const difference = (x[i] ?? 0) - (y[i] ?? 0);
    if (difference !== 0) return difference;
  }
  return 0;
}

/** Whether a version meets every specifier. Pre-releases never do. */
export function satisfies(version: string, specifiers: Specifier[]): boolean {
  if (releaseNumbers(version) === null) return false;
  return specifiers.every(({op, version: bound}) => {
    if (bound.endsWith('.*')) {
      if (op !== '==' && op !== '!=') throw new Error(`Unsupported ${op}${bound}`);
      const prefix = bound.slice(0, -2).split('.');
      const matches = version.split('.').slice(0, prefix.length).join('.') === prefix.join('.');
      return op === '==' ? matches : !matches;
    }
    const order = compareVersions(version, bound);
    switch (op) {
      case '==': return order === 0;
      case '!=': return order !== 0;
      case '>=': return order >= 0;
      case '<=': return order <= 0;
      case '>': return order > 0;
      case '<': return order < 0;
      case '~=': {
        // ~=X.Y.Z means >=X.Y.Z and ==X.Y.*
        const prefix = bound.split('.').slice(0, -1);
        return order >= 0 &&
               version.split('.').slice(0, prefix.length).join('.') === prefix.join('.');
      }
    }
  });
}
