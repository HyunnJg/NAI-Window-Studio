import { tx } from '../../interfaceLanguage';
/** Work on straight-alpha RGBA pixels. No canvas, network or project writes. */
interface Raster {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

export interface PixelSnapOptions {
  palette: 'off' | 'auto' | 'custom';
  customPalette?: string[];
  avoidOverRefining: boolean;
  upscale: boolean;
}

export const PIXEL_SNAP_MAX_SIDE = 8192;
export const PIXEL_SNAP_MAX_PIXELS = 16 * 1024 * 1024;

type Checkpoint = () => void | Promise<void>;

async function edgeProfile(source: Raster, horizontal: boolean, checkpoint: Checkpoint) {
  const { data, width, height } = source;
  const length = horizontal ? width : height;
  const across = horizontal ? height : width;
  const increment = horizontal ? 4 : width * 4;
  const edges = new Float64Array(length);
  const samples = Math.min(across, 64);
  for (let s = 0; s < samples; s++) {
    await checkpoint();
    const line = Math.floor((s + 0.5) * across / samples);
    let pos = horizontal ? line * width * 4 : line * 4;
    for (let i = 1; i < length; i++) {
      const next = pos + increment;
      const a = data[pos + 3];
      const b = data[next + 3];
      let difference = Math.abs(a - b);
      for (let c = 0; c < 3; c++) {
        difference += Math.abs(data[pos + c] * a - data[next + c] * b) / 255;
      }
      edges[i] += difference;
      pos = next;
    }
  }
  return edges;
}

// Estimate cell width from distances between prominent edges, including missing
// boundaries between adjacent cells of the same color. A quarter-pixel search
// accommodates images rescaled by a non-integer factor.
function gridAxis(edges: Float64Array, avoidRefining: boolean) {
  const mean = edges.reduce((a, b) => a + b, 0) / edges.length;
  const peaks: number[] = [];
  const gaps = new Uint32Array(129);
  for (let i = 1; i < edges.length; i++) {
    if (edges[i] <= mean || edges[i] <= edges[i - 1] || edges[i] < (edges[i + 1] ?? 0)) continue;
    if (peaks.length) {
      const distance = i - peaks[peaks.length - 1];
      if (distance < gaps.length) gaps[distance]++;
    }
    peaks.push(i);
  }
  let step = 1;
  let best = 0.70;
  if (peaks.length >= 4) {
    for (let candidate = 2; candidate <= Math.min(32, edges.length / 4); candidate += 0.25) {
      let score = 0;
      for (let d = 1; d < gaps.length; d++) {
        if (!gaps[d]) continue;
        const multiple = Math.max(1, Math.round(d / candidate));
        const error = (d - multiple * candidate) / Math.max(1, candidate * 0.25);
        score += gaps[d] * Math.max(0, 1 - error * error) / Math.sqrt(multiple);
      }
      score /= peaks.length - 1;
      if (score > best) { best = score; step = candidate; }
    }
  }
  if (step === 1) return { step, phase: 0 };
  let x = 0;
  let y = 0;
  for (const peak of peaks) {
    const angle = 2 * Math.PI * peak / step;
    x += Math.cos(angle);
    y += Math.sin(angle);
  }
  // Randomly spaced edges can produce a plausible average gap without
  // occupying a common grid. Preserve the original axis in that case.
  if (Math.hypot(x, y) < peaks.length * 0.45) return { step: 1, phase: 0 };
  const phase = Math.atan2(y, x) * step / (2 * Math.PI);
  let borderEnergy = 0, borderCount = 0, middle = 0, total = 0;
  for (let i = 1; i < edges.length; i++) {
    const cell = (i - phase) / step;
    const distance = Math.abs(cell - Math.round(cell));
    if (distance <= 0.25) {
      borderEnergy += edges[i];
      borderCount++;
    }
    if (distance >= 0.40) middle += edges[i];
    total += edges[i];
  }
  // Pixel cells have relatively flat interiors. Periodic variation mixed
  // into fine texture can otherwise masquerade as a grid of much larger cells.
  const interiorCount = edges.length - 1 - borderCount;
  if (borderEnergy * interiorCount <= 1.5 * (total - borderEnergy) * borderCount) return { step: 1, phase: 0 };
  // Keep genuine half-cell detail when secondary edges line up halfway
  // between the prominent boundaries.
  if (!avoidRefining && step >= 3 && middle > total * 0.15) step /= 2;
  return { step, phase };
}

// Sparse drawings often skip many cell boundaries. Find the largest integer
// grid shared by their strong outlines, above the background grain.
function sparseGridAxis(edges: Float64Array) {
  const sorted = edges.slice(1).sort();
  const median = sorted[sorted.length >> 1];
  const deviations = sorted.map(value => Math.abs(value - median)).sort();
  const threshold = median + Math.max(3 * deviations[deviations.length >> 1], median * 0.25);
  const peaks: number[] = [];
  for (let i = 1; i < edges.length; i++) {
    if (edges[i] > threshold && edges[i] > edges[i - 1] && edges[i] >= (edges[i + 1] ?? 0)) peaks.push(i);
  }
  for (let step = Math.min(32, Math.floor(edges.length / 4)); step >= 2; step--) {
    const counts = new Uint16Array(step);
    for (const peak of peaks) counts[peak % step]++;
    const support = Math.max(...counts);
    if (support >= Math.max(5, Math.ceil(12 / Math.log2(step)), peaks.length * 0.9)) {
      return { step, phase: counts.indexOf(support) };
    }
  }
  return { step: 1, phase: 0 };
}

function cellBoundaries(edges: Float64Array, avoidRefining: boolean) {
  const length = edges.length;
  let grid = gridAxis(edges, avoidRefining);
  if (grid.step === 1 && length >= 8) grid = sparseGridAxis(edges);
  const { step, phase } = grid;
  const result = [0];
  for (let edge = phase; edge < length; edge += step) {
    const end = Math.round(edge);
    if (end > result[result.length - 1] && end < length) result.push(end);
  }
  result.push(length);
  return result;
}

type RGB = [number, number, number];
interface Bin { rgb: RGB; weight: number }
function colorKey(r: number, g: number, b: number) {
  return ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
}

// Weighted median cut on a bounded sample. Transparent pixels do not add colors.
async function automaticPalette(data: Uint8ClampedArray, checkpoint: Checkpoint): Promise<RGB[]> {
  const bins = new Map<number, Bin>();
  const count = Math.min(65536, data.length / 4);
  for (let s = 0; s < count; s++) {
    if (s % 4096 === 0) await checkpoint();
    const p = Math.floor((s + 0.5) * (data.length / 4) / count) * 4;
    const alpha = data[p + 3];
    if (!alpha) continue;
    const key = colorKey(data[p], data[p + 1], data[p + 2]);
    let bin = bins.get(key);
    if (!bin) { bin = { rgb: [0, 0, 0], weight: 0 }; bins.set(key, bin); }
    for (let c = 0; c < 3; c++) bin.rgb[c] += data[p + c] * alpha;
    bin.weight += alpha;
  }
  const colors = Array.from(bins.values());
  for (const bin of colors) {
    for (let c = 0; c < 3; c++) bin.rgb[c] /= bin.weight;
  }
  if (!colors.length) return [];
  const boxes = [colors];
  while (boxes.length < 32) {
    await checkpoint();
    let selected = -1;
    let channel = 0;
    let highest = 0;
    boxes.forEach((box, index) => {
      if (box.length < 2) return;
      const lo = [255, 255, 255], hi = [0, 0, 0];
      let weight = 0;
      for (const bin of box) {
        weight += bin.weight;
        for (let c = 0; c < 3; c++) {
          lo[c] = Math.min(lo[c], bin.rgb[c]);
          hi[c] = Math.max(hi[c], bin.rgb[c]);
        }
      }
      for (let c = 0; c < 3; c++) {
        const score = (hi[c] - lo[c]) ** 2 * weight;
        if (score > highest) { highest = score; selected = index; channel = c; }
      }
    });
    if (selected < 0) break;
    const box = boxes[selected].sort((a, b) => a.rgb[channel] - b.rgb[channel]);
    const half = box.reduce((sum, b) => sum + b.weight, 0) / 2;
    let split = 0;
    let weight = 0;
    do { weight += box[split++].weight; } while (weight < half && split < box.length - 1);
    boxes.splice(selected, 1, box.slice(0, split), box.slice(split));
  }
  return boxes.map(box => {
    const color: RGB = [0, 0, 0];
    let weight = 0;
    for (const bin of box) {
      for (let c = 0; c < 3; c++) color[c] += bin.rgb[c] * bin.weight;
      weight += bin.weight;
    }
    for (let c = 0; c < 3; c++) color[c] = Math.round(color[c] / weight);
    return color;
  });
}

async function applyPalette(data: Uint8ClampedArray, colors: RGB[], checkpoint: Checkpoint) {
  if (!colors.length) return;
  const cache = new Int16Array(32768).fill(-1);
  const exactColors = new Set(colors.map(([r, g, b]) => (r << 16) | (g << 8) | b));
  for (let p = 0; p < data.length; p += 4) {
    if (p % (65536 * 4) === 0) await checkpoint();
    if (!data[p + 3]) continue;
    if (exactColors.has((data[p] << 16) | (data[p + 1] << 8) | data[p + 2])) continue;
    const key = colorKey(data[p], data[p + 1], data[p + 2]);
    let match = cache[key];
    if (match < 0) {
      const red = (data[p] & 248) + 3.5;
      const green = (data[p + 1] & 248) + 3.5;
      const blue = (data[p + 2] & 248) + 3.5;
      let closest = Infinity;
      colors.forEach(([r, g, b], i) => {
        const d = (r - red) ** 2 + (g - green) ** 2 + (b - blue) ** 2;
        if (d < closest) { closest = d; match = i; }
      });
      cache[key] = match;
    }
    const rgb = colors[match];
    data[p] = rgb[0]; data[p + 1] = rgb[1]; data[p + 2] = rgb[2];
  }
}

export async function pixelSnap(source: Raster, options: PixelSnapOptions, signal?: AbortSignal): Promise<Raster> {
  const { width, height, data } = source;
  if (![width, height].every(n => Number.isInteger(n) && n > 0 && n <= PIXEL_SNAP_MAX_SIDE) ||
      width * height > PIXEL_SNAP_MAX_PIXELS || !(data instanceof Uint8ClampedArray) ||
      data.length !== width * height * 4) throw Error(tx('Pixel Snap 이미지 크기를 확인해 주세요.'));
  const palette = options.customPalette;
  if (options.palette === 'custom' && (!Array.isArray(palette) || !palette.length || palette.length > 64 ||
      !palette.every(c => typeof c === 'string' && /^#[\da-f]{6}$/i.test(c)))) throw Error(tx('사용자 팔레트에 #RRGGBB 색상 1~64개를 입력해 주세요.'));
  let lastYield = performance.now();
  const checkpoint: Checkpoint = () => {
    signal?.throwIfAborted();
    if (performance.now() - lastYield >= 12) {
      return new Promise(resolve => setTimeout(() => {
        lastYield = performance.now();
        resolve();
      }, 0));
    }
  };
  const xs = cellBoundaries(await edgeProfile(source, true, checkpoint), options.avoidOverRefining);
  const ys = cellBoundaries(await edgeProfile(source, false, checkpoint), options.avoidOverRefining);
  const columns = xs.length - 1, rows = ys.length - 1;
  const nativeSize = columns === width && rows === height;
  const snapped = nativeSize ? new Uint8ClampedArray(data) : new Uint8ClampedArray(columns * rows * 4);
  for (let row = 0; !nativeSize && row < rows; row++) {
    await checkpoint();
    for (let col = 0; col < columns; col++) {
      let r = 0, g = 0, b = 0, alpha = 0;
      for (let y = ys[row]; y < ys[row + 1]; y++) {
        for (let x = xs[col]; x < xs[col + 1]; x++) {
          const p = 4 * (y * width + x);
          const a = data[p + 3];
          alpha += a;
          r += data[p] * a;
          g += data[p + 1] * a;
          b += data[p + 2] * a;
        }
      }
      const p = 4 * (row * columns + col);
      if (alpha) {
        snapped[p] = r / alpha;
        snapped[p + 1] = g / alpha;
        snapped[p + 2] = b / alpha;
      }
      snapped[p + 3] = alpha / ((xs[col + 1] - xs[col]) * (ys[row + 1] - ys[row]));
    }
  }
  if (options.palette === 'auto') await applyPalette(snapped, await automaticPalette(snapped, checkpoint), checkpoint);
  if (options.palette === 'custom') await applyPalette(snapped, palette!.map(c =>
    [parseInt(c.slice(1, 3), 16), parseInt(c.slice(3, 5), 16), parseInt(c.slice(5), 16)]), checkpoint);
  if (!options.upscale || nativeSize) {
    return { width: columns, height: rows, data: snapped };
  }
  const words = new Uint32Array(snapped.buffer);
  const out = new Uint32Array(width * height);
  for (let row = 0; row < rows; row++) {
    await checkpoint();
    const start = ys[row] * width;
    for (let col = 0; col < columns; col++) out.fill(words[row * columns + col], start + xs[col], start + xs[col + 1]);
    for (let y = ys[row] + 1; y < ys[row + 1]; y++) out.copyWithin(y * width, start, start + width);
  }
  return { width, height, data: new Uint8ClampedArray(out.buffer) };
}
