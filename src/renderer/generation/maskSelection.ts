// Local, bounded multi-source shortest paths. Marks are 1 (include), 2
// (exclude) or 0. A tie goes to exclusion. Each step consumes distance,
// and crossing a strong colour or alpha edge quickly exhausts the budget.
export const MASK_SIDE = 768;
export const MASK_PIXELS = 512 * MASK_SIDE;

export function maskGrid(width: number, height: number) {
  const ratio = Math.min(
    1,
    MASK_SIDE / Math.max(width, height),
    Math.sqrt(MASK_PIXELS / (width * height)),
  );
  return {
    width: Math.max(1, Math.floor(width * ratio)),
    height: Math.max(1, Math.floor(height * ratio)),
  };
}

export interface MaskSamples {
  width: number;
  height: number;
  rgba: Uint8ClampedArray;
  marks: Uint8Array;
}

export function selectMask({ width, height, rgba, marks }: MaskSamples) {
  const n = width * height;
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < 1 ||
    height < 1 ||
    Math.max(width, height) > MASK_SIDE ||
    n > MASK_PIXELS ||
    marks.length !== n ||
    rgba.length !== n * 4 ||
    !marks.includes(1) ||
    !marks.includes(2)
  )
    throw Error('MASK_INPUT');

  // Low bit = owner. Unreached pixels and exclusions are even.
  const limit = 2 * Math.ceil(Math.min(width, height) * 0.2) + 1;
  const costs = new Uint16Array(n).fill(limit + 1);
  // Bucket queue with one entry per pixel, even when a better path is found.
  const heads = new Int32Array(limit + 1).fill(-1);
  const next = new Int32Array(n);
  const prev = new Int32Array(n);
  function queue(i: number, cost: number) {
    const old = costs[i];
    if (old <= limit) {
      if (prev[i] < 0) heads[old] = next[i];
      else next[prev[i]] = next[i];
      if (next[i] >= 0) prev[next[i]] = prev[i];
    }
    costs[i] = cost;
    prev[i] = -1;
    next[i] = heads[cost];
    if (next[i] >= 0) prev[next[i]] = i;
    heads[cost] = i;
  }
  for (let i = 0; i < n; i++) {
    if (marks[i] === 1 || marks[i] === 2) queue(i, 2 - marks[i]);
  }
  function visit(i: number, j: number) {
    if (costs[j] <= costs[i] + 2) return;
    const a = i * 4,
      b = j * 4;
    const diff = Math.max(
      Math.abs(rgba[a] - rgba[b]),
      Math.abs(rgba[a + 1] - rgba[b + 1]),
      Math.abs(rgba[a + 2] - rgba[b + 2]),
      Math.abs(rgba[a + 3] - rgba[b + 3]),
    );
    const cost = costs[i] + 2 * (1 + Math.floor((diff * diff) / 12));
    if (cost <= limit && cost < costs[j]) queue(j, cost);
  }
  for (let step = 0; step <= limit; step++) {
    for (let i = heads[step]; i >= 0; i = next[i]) {
      if (i >= width) visit(i, i - width);
      if (i + width < n) visit(i, i + width);
      if (i % width !== 0) visit(i, i - 1);
      if (i % width !== width - 1) visit(i, i + 1);
    }
  }
  const result = new Uint8Array(n);
  for (let i = 0; i < n; i++) result[i] = costs[i] % 2;
  return result;
}
