import * as tf from '@tensorflow/tfjs';
import * as cocoSsd from '@tensorflow-models/coco-ssd';
import * as mobilenet from '@tensorflow-models/mobilenet';
import { createWorker } from 'tesseract.js';
import type { DetectedObject } from '../types';
import { apiFetch } from './api';
import { relativePosition } from './context';

export type ModelStatus = 'idle' | 'loading' | 'ready' | 'error';

let detector: cocoSsd.ObjectDetection | null = null;
let captioner: mobilenet.MobileNet | null = null;
let ocrWorker: Awaited<ReturnType<typeof createWorker>> | null = null;

export async function loadModels(onProgress?: (msg: string) => void): Promise<void> {
  await tf.ready();
  onProgress?.('Loading object detection model...');
  detector = await cocoSsd.load({ base: 'lite_mobilenet_v2' });
  onProgress?.('Loading scene understanding model...');
  captioner = await mobilenet.load({ version: 2, alpha: 1.0 });
  onProgress?.('Preparing text reader...');
  ocrWorker = await createWorker('eng');
  onProgress?.('Models ready.');
}

export function modelsReady(): boolean {
  return detector !== null && captioner !== null && ocrWorker !== null;
}

export async function detectObjects(video: HTMLVideoElement): Promise<DetectedObject[]> {
  if (!detector) return [];
  const predictions = await detector.detect(video, 20, 0.35);
  return predictions.map((p) => ({
    class: p.class,
    score: p.score,
    bbox: [p.bbox[0], p.bbox[1], p.bbox[2], p.bbox[3]] as [number, number, number, number],
    position: relativePosition(
      [p.bbox[0], p.bbox[1], p.bbox[2], p.bbox[3]],
      video.videoWidth || 640,
      video.videoHeight || 480
    ),
  }));
}

let yoloBackendAvailable: boolean | null = null;
let lastBackendCheckAt = 0;
const frameCanvas = typeof document !== 'undefined' ? document.createElement('canvas') : null;
const restSessionId = typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : 'camera-main';

/**
 * Prefer FastAPI YOLOv8 + ByteTrack backend when reachable, falling back cleanly
 * to in-browser TensorFlow.js COCO-SSD when offline.
 */
export async function detectObjectsSmart(
  video: HTMLVideoElement,
  conf = 0.3
): Promise<DetectedObject[]> {
  const vw = video.videoWidth || 640;
  const vh = video.videoHeight || 480;
  const now = Date.now();

  if (yoloBackendAvailable === false && now - lastBackendCheckAt > 15000) {
    yoloBackendAvailable = null;
  }

  if (yoloBackendAvailable !== false && frameCanvas) {
    try {
      const maxDim = 640;
      const scale = Math.min(1, maxDim / Math.max(vw, vh));
      const cw = Math.max(160, Math.round(vw * scale));
      const ch = Math.max(120, Math.round(vh * scale));
      frameCanvas.width = cw;
      frameCanvas.height = ch;
      const ctx = frameCanvas.getContext('2d');
      if (ctx) {
        ctx.drawImage(video, 0, 0, cw, ch);
        const blob = await new Promise<Blob | null>((resolve) =>
          frameCanvas.toBlob(resolve, 'image/jpeg', 0.72)
        );
        if (blob) {
          const form = new FormData();
          form.append('file', blob, 'frame.jpg');
          form.append('conf', String(conf));
          form.append('imgsz', '480');
          form.append('track', 'true');
          form.append('session_id', restSessionId);

          const res = await apiFetch('/api/detect', { method: 'POST', body: form }, 8000);
          if (res.ok) {
            yoloBackendAvailable = true;
            lastBackendCheckAt = now;
            const data = (await res.json()) as {
              detections?: Array<{
                class_name: string;
                confidence: number;
                bbox_norm: [number, number, number, number];
                position: string;
                track_id?: number;
                movement?: string;
              }>;
            };
            return (data.detections ?? []).map((d) => {
              const [nx, ny, nw, nh] = d.bbox_norm;
              return {
                class: d.class_name,
                score: d.confidence,
                bbox: [nx * vw, ny * vh, nw * vw, nh * vh] as [number, number, number, number],
                position: d.position.toLowerCase(),
                distance: d.track_id != null ? `ID #${String(d.track_id).padStart(2, '0')} · ${d.movement ?? 'Stationary'}` : undefined,
              };
            });
          }
          yoloBackendAvailable = false;
          lastBackendCheckAt = now;
        }
      }
    } catch {
      yoloBackendAvailable = false;
      lastBackendCheckAt = now;
    }
  }

  return detectObjects(video);
}

/**
 * Classify dominant visible items using MobileNet's 1,000 ImageNet classes
 * to recognize everyday objects outside COCO's 80-class vocabulary.
 */
export async function classifyVisibleItems(
  video: HTMLVideoElement,
  topK = 3
): Promise<Array<{ className: string; probability: number }>> {
  if (!captioner) return [];
  try {
    const results = await captioner.classify(video, topK);
    return results
      .filter((r) => r.probability >= 0.15)
      .map((r) => ({
        className: r.className.split(',')[0].trim(),
        probability: r.probability,
      }));
  } catch {
    return [];
  }
}

const IMAGENET_LABELS: Record<string, string[]> = {
  laptop: ['notebook', 'laptop', 'computer', 'monitor'],
  desktop_computer: ['computer', 'monitor', 'screen'],
  monitor: ['screen', 'monitor'],
};

/** Approximate a scene description using MobileNet's whole-image classification. */
export async function describeScene(video: HTMLVideoElement): Promise<string> {
  if (!captioner) return 'Scene understanding model is still loading.';
  const result = await captioner.classify(video, 1);
  if (!result.length) return 'I cannot get a clear view of the scene.';
  const top = result[0];
  return `This looks like ${article(top.className)}${top.className}, ${Math.round(top.probability * 100)} percent confidence.`;
}

function article(word: string): string {
  return /^[aeiou]/i.test(word) ? 'an ' : 'a ';
}

/** Run OCR on the current video frame (rendered to canvas). Returns cleaned text. */
export async function readText(video: HTMLVideoElement, canvas: HTMLCanvasElement): Promise<string> {
  if (!ocrWorker) return '';
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';
  canvas.width = video.videoWidth || 640;
  canvas.height = video.videoHeight || 480;
  ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
  const result = await ocrWorker.recognize(canvas);
  return result.data.text;
}

export async function closeModels(): Promise<void> {
  detector?.dispose();
  detector = null;
  captioner = null;
  await ocrWorker?.terminate();
  ocrWorker = null;
}
