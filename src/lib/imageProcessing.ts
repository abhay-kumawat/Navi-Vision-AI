/**
 * Classical image processing pipeline for the Image Lab.
 * All operations run on raw pixel data from a captured camera frame.
 */

export type PixelMatrix = Uint8ClampedArray;

export function toGrayscale(data: PixelMatrix): PixelMatrix {
  const out = new Uint8ClampedArray(data.length);
  for (let i = 0; i < data.length; i += 4) {
    const g = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    out[i] = out[i + 1] = out[i + 2] = g;
    out[i + 3] = data[i + 3];
  }
  return out;
}

export function gaussianBlur(data: PixelMatrix, w: number, h: number, radius = 2): PixelMatrix {
  const kernel = gaussianKernel(radius);
  const k = kernel.length;
  const half = Math.floor(k / 2);
  const out = new Uint8ClampedArray(data.length);

  // Horizontal pass
  const tmp = new Uint8ClampedArray(data.length);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let sum = 0;
      for (let ki = 0; ki < k; ki++) {
        const px = Math.min(w - 1, Math.max(0, x + ki - half));
        sum += data[(y * w + px) * 4] * kernel[ki];
      }
      tmp[(y * w + x) * 4] = sum;
      tmp[(y * w + x) * 4 + 3] = 255;
    }
  }
  // Vertical pass
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let sum = 0;
      for (let ki = 0; ki < k; ki++) {
        const py = Math.min(h - 1, Math.max(0, y + ki - half));
        sum += tmp[(py * w + x) * 4] * kernel[ki];
      }
      out[(y * w + x) * 4] = out[(y * w + x) * 4 + 1] = out[(y * w + x) * 4 + 2] = sum;
      out[(y * w + x) * 4 + 3] = 255;
    }
  }
  return out;
}

function gaussianKernel(radius: number): number[] {
  const sigma = Math.max(0.5, radius / 2);
  const size = radius * 2 + 1;
  const kernel: number[] = [];
  let total = 0;
  for (let i = -radius; i <= radius; i++) {
    const v = Math.exp(-(i * i) / (2 * sigma * sigma));
    kernel.push(v);
    total += v;
  }
  return kernel.map((v) => v / total);
}

export function medianFilter(data: PixelMatrix, w: number, h: number, size = 3): PixelMatrix {
  const half = Math.floor(size / 2);
  const out = new Uint8ClampedArray(data.length);
  const window: number[] = [];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      window.length = 0;
      for (let dy = -half; dy <= half; dy++) {
        for (let dx = -half; dx <= half; dx++) {
          const py = Math.min(h - 1, Math.max(0, y + dy));
          const px = Math.min(w - 1, Math.max(0, x + dx));
          window.push(data[(py * w + px) * 4]);
        }
      }
      window.sort((a, b) => a - b);
      const med = window[Math.floor(window.length / 2)];
      const idx = (y * w + x) * 4;
      out[idx] = out[idx + 1] = out[idx + 2] = med;
      out[idx + 3] = 255;
    }
  }
  return out;
}

/** Contrast Limited Adaptive Histogram Equalization on the luminance channel. */
export function clahe(data: PixelMatrix, w: number, h: number, tiles = 8, clipLimit = 3): PixelMatrix {
  const gray = toGrayscale(data);
  const out = new Uint8ClampedArray(data.length);
  const tw = Math.ceil(w / tiles);
  const th = Math.ceil(h / tiles);

  // Build histograms per tile
  const hists: number[][][] = [];
  for (let ty = 0; ty < tiles; ty++) {
    const row: number[][] = [];
    for (let tx = 0; tx < tiles; tx++) {
      const hist = new Array(256).fill(0) as number[];
      for (let y = ty * th; y < Math.min(h, (ty + 1) * th); y++) {
        for (let x = tx * tw; x < Math.min(w, (tx + 1) * tw); x++) {
          hist[gray[(y * w + x) * 4]]++;
        }
      }
      row[tx] = hist;
    }
    hists[ty] = row;
  }

  // CDF lookup per tile with clipping
  const maps: Uint8ClampedArray[][] = [];
  const totalPerTile = tw * th;
  for (let ty = 0; ty < tiles; ty++) {
    maps[ty] = [];
    for (let tx = 0; tx < tiles; tx++) {
      const hist = hists[ty][tx];
      const clipCount = (clipLimit * totalPerTile) / 256;
      let excess = 0;
      for (let i = 0; i < 256; i++) {
        if (hist[i] > clipCount) {
          excess += hist[i] - clipCount;
          hist[i] = clipCount;
        }
      }
      const redistribute = excess / 256;
      const lut = new Uint8ClampedArray(256);
      let cdf = 0;
      for (let i = 0; i < 256; i++) {
        cdf += hist[i] + redistribute;
        lut[i] = Math.min(255, (cdf / totalPerTile) * 255);
      }
      maps[ty][tx] = lut;
    }
  }

  // Bilinear interpolation between tile maps to avoid block artifacts
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const fx = x / tw - 0.5;
      const fy = y / th - 0.5;
      const tx1 = Math.max(0, Math.min(tiles - 1, Math.floor(fx)));
      const ty1 = Math.max(0, Math.min(tiles - 1, Math.floor(fy)));
      const tx2 = Math.min(tiles - 1, tx1 + 1);
      const ty2 = Math.min(tiles - 1, ty1 + 1);
      const wx = Math.min(1, Math.max(0, fx - tx1));
      const wy = Math.min(1, Math.max(0, fy - ty1));
      const v = gray[(y * w + x) * 4];
      const val =
        maps[ty1][tx1][v] * (1 - wx) * (1 - wy) +
        maps[ty1][tx2][v] * wx * (1 - wy) +
        maps[ty2][tx1][v] * (1 - wx) * wy +
        maps[ty2][tx2][v] * wx * wy;
      const idx = (y * w + x) * 4;
      out[idx] = out[idx + 1] = out[idx + 2] = val;
      out[idx + 3] = 255;
    }
  }
  return out;
}

/** Adaptive threshold using local mean (integral image). */
export function adaptiveThreshold(data: PixelMatrix, w: number, h: number, blockSize = 15, c = 8): PixelMatrix {
  const gray = toGrayscale(data);
  const out = new Uint8ClampedArray(data.length);

  // Integral image for fast local means
  const integral = new Float64Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) {
    let rowSum = 0;
    for (let x = 0; x < w; x++) {
      rowSum += gray[(y * w + x) * 4];
      integral[(y + 1) * (w + 1) + (x + 1)] = integral[y * (w + 1) + (x + 1)] + rowSum;
    }
  }

  const half = Math.floor(blockSize / 2);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const y1 = Math.max(0, y - half), y2 = Math.min(h - 1, y + half);
      const x1 = Math.max(0, x - half), x2 = Math.min(w - 1, x + half);
      const area = (y2 - y1 + 1) * (x2 - x1 + 1);
      const sum =
        integral[(y2 + 1) * (w + 1) + (x2 + 1)] - integral[y1 * (w + 1) + (x2 + 1)] -
        integral[(y2 + 1) * (w + 1) + x1] + integral[y1 * (w + 1) + x1];
      const mean = sum / area;
      const idx = (y * w + x) * 4;
      const val = gray[idx] > mean - c ? 255 : 0;
      out[idx] = out[idx + 1] = out[idx + 2] = val;
      out[idx + 3] = 255;
    }
  }
  return out;
}

/** Sobel-based Canny-style edge detection with hysteresis. */
export function edgeDetect(data: PixelMatrix, w: number, h: number, lowRatio = 0.08, highRatio = 0.18): PixelMatrix {
  const gray = toGrayscale(data);
  const mag = new Float32Array(w * h);
  const dir = new Uint8Array(w * h);

  // Sobel gradients
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const gx =
        -gray[((y - 1) * w + (x - 1)) * 4] - 2 * gray[(y * w + (x - 1)) * 4] - gray[((y + 1) * w + (x - 1)) * 4] +
        gray[((y - 1) * w + (x + 1)) * 4] + 2 * gray[(y * w + (x + 1)) * 4] + gray[((y + 1) * w + (x + 1)) * 4];
      const gy =
        -gray[((y - 1) * w + (x - 1)) * 4] - 2 * gray[((y - 1) * w + x) * 4] - gray[((y - 1) * w + (x + 1)) * 4] +
        gray[((y + 1) * w + (x - 1)) * 4] + 2 * gray[((y + 1) * w + x) * 4] + gray[((y + 1) * w + (x + 1)) * 4];
      const i = y * w + x;
      mag[i] = Math.sqrt(gx * gx + gy * gy);
      dir[i] = (Math.atan2(gy, gx) * 4) / Math.PI + 2; // quantized to 4 directions
    }
  }

  let maxMag = 0;
  for (let i = 0; i < mag.length; i++) maxMag = Math.max(maxMag, mag[i]);
  const low = maxMag * lowRatio * 4;
  const high = maxMag * highRatio * 4;

  // Non-maximum suppression
  const nms = new Float32Array(w * h);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const angle = dir[i] & 3;
      let a = 0, b = 0;
      if (angle === 0) { a = mag[i - 1]; b = mag[i + 1]; }
      else if (angle === 1) { a = mag[i - w + 1]; b = mag[i + w - 1]; }
      else if (angle === 2) { a = mag[i - w]; b = mag[i + w]; }
      else { a = mag[i - w - 1]; b = mag[i + w + 1]; }
      nms[i] = mag[i] >= a && mag[i] >= b ? mag[i] : 0;
    }
  }

  // Hysteresis: strong seeds, weak neighbors grow via simple BFS
  const out = new Uint8ClampedArray(data.length);
  const stack: number[] = [];
  const edges = new Uint8Array(w * h);
  for (let i = 0; i < nms.length; i++) {
    if (nms[i] > high) {
      edges[i] = 1;
      stack.push(i);
    }
  }
  while (stack.length) {
    const i = stack.pop()!;
    const y = Math.floor(i / w), x = i % w;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const ny = y + dy, nx = x + dx;
        if (ny < 0 || ny >= h || nx < 0 || nx >= w) continue;
        const ni = ny * w + nx;
        if (!edges[ni] && nms[ni] > low) {
          edges[ni] = 1;
          stack.push(ni);
        }
      }
    }
  }
  for (let i = 0; i < edges.length; i++) {
    const idx = i * 4;
    out[idx] = out[idx + 1] = out[idx + 2] = edges[i] ? 255 : 0;
    out[idx + 3] = 255;
  }
  return out;
}

export interface PipelineTiming {
  name: string;
  ms: number;
}

export interface PipelineResult {
  data: PixelMatrix;
  timings: PipelineTiming[];
  totalMs: number;
}

/** Full document-enhancement pipeline: grayscale → CLAHE → median → adaptive threshold → edges. */
export function runDocumentPipeline(data: PixelMatrix, w: number, h: number): PipelineResult {
  const steps = [
    (d: PixelMatrix) => toGrayscale(d),
    (d: PixelMatrix, cw: number, ch: number) => clahe(d, cw, ch),
    (d: PixelMatrix, cw: number, ch: number) => medianFilter(d, cw, ch, 3),
    (d: PixelMatrix, cw: number, ch: number) => adaptiveThreshold(d, cw, ch),
    (d: PixelMatrix, cw: number, ch: number) => edgeDetect(d, cw, ch),
  ];
  const names = ['Grayscale', 'CLAHE', 'Median Filter', 'Adaptive Threshold', 'Edge Detection'];
  let current = data;
  const t0 = performance.now();
  const timings: PipelineTiming[] = [];
  for (let i = 0; i < steps.length; i++) {
    const s = performance.now();
    current = steps[i](current, w, h);
    timings.push({ name: names[i], ms: Math.round((performance.now() - s) * 10) / 10 });
  }
  return { data: current, timings, totalMs: Math.round((performance.now() - t0) * 10) / 10 };
}

/** Single-step pipelines for the Lab's per-algorithm view. */
export function runSingle(name: string, data: PixelMatrix, w: number, h: number): { result: PixelMatrix; ms: number } {
  const t0 = performance.now();
  let result: PixelMatrix;
  switch (name) {
    case 'Grayscale': result = toGrayscale(data); break;
    case 'Gaussian Blur': result = gaussianBlur(data, w, h); break;
    case 'Median Filter': result = medianFilter(data, w, h); break;
    case 'CLAHE': result = clahe(data, w, h); break;
    case 'Adaptive Threshold': result = adaptiveThreshold(data, w, h); break;
    case 'Edge Detection': result = edgeDetect(data, w, h); break;
    default: result = data;
  }
  return { result, ms: Math.round((performance.now() - t0) * 10) / 10 };
}

export const ALGORITHMS = ['Grayscale', 'Gaussian Blur', 'Median Filter', 'CLAHE', 'Adaptive Threshold', 'Edge Detection'];
