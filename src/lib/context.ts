import type { DetectedObject } from '../types';

/**
 * Derive a human-readable relative position from a bounding box,
 * normalized to 0..1 relative to the frame.
 */
export function relativePosition(bbox: [number, number, number, number], frameW: number, frameH: number): string {
  const [x, y, w, h] = bbox;
  const cx = (x + w / 2) / frameW;
  const cy = (y + h / 2) / frameH;

  const horizontal = cx < 0.33 ? 'left' : cx > 0.66 ? 'right' : 'center';
  const vertical = cy < 0.33 ? 'near the top' : cy > 0.66 ? 'near the bottom' : null;

  if (vertical) {
    return horizontal === 'center' ? vertical : `${vertical} ${horizontal}`;
  }
  return horizontal;
}

/** A thing large in the frame is likely close to the camera. */
export function isClose(bbox: [number, number, number, number], frameW: number, frameH: number): boolean {
  return (bbox[2] * bbox[3]) / (frameW * frameH) > 0.25;
}

const CONTAINERS = new Set(['dining table', 'desk', 'table', 'bed', 'sofa', 'couch', 'counter']);

function cleanedClasses(objects: DetectedObject[]): string[] {
  const counts = new Map<string, number>();
  for (const o of objects) counts.set(o.class, (counts.get(o.class) ?? 0) + 1);
  return [...counts.keys()];
}

/**
 * Context-aware description: instead of listing every object,
 * group items on surfaces and mention large (close) obstacles.
 */
export function describeScene(objects: DetectedObject[], frameW: number, frameH: number): string {
  if (objects.length === 0) {
    return 'No familiar objects in view. Point the camera around the room.';
  }

  const parts: string[] = [];

  // Group items resting on a surface (their bottom edge sits inside the surface's box)
  const surfaces = objects.filter((o) => CONTAINERS.has(o.class));
  const onSurface = new Map<string, DetectedObject[]>();
  const remaining: DetectedObject[] = [];

  for (const obj of objects) {
    if (CONTAINERS.has(obj.class)) continue;
    const [ox, oy, ow, oh] = obj.bbox;
    const objBottom = oy + oh;
    const surface = surfaces.find((s) => {
      const [sx, sy, sw, sh] = s.bbox;
      return objBottom >= sy && objBottom <= sy + sh && ox + ow / 2 >= sx && ox + ow / 2 <= sx + sw;
    });
    if (surface) {
      const list = onSurface.get(surface.class) ?? [];
      list.push(obj);
      onSurface.set(surface.class, list);
    } else {
      remaining.push(obj);
    }
  }

  for (const [surface, items] of onSurface) {
    const names = summarize(items);
    parts.push(`${capitalize(names)} on the ${surface}`);
  }

  for (const obj of remaining) {
    if (isClose(obj.bbox, frameW, frameH) && !CONTAINERS.has(obj.class)) {
      parts.push(`a ${obj.class} directly in front of you`);
    } else {
      parts.push(`a ${obj.class} ${obj.position}`);
    }
  }

  if (parts.length === 0) {
    return `You can see ${summarize(objects)}.`;
  }

  const sentence = parts.slice(0, 4).join(', ');
  return capitalize(sentence) + '.';
}

/** "2 chairs and a bottle" style summary */
export function summarize(objects: DetectedObject[]): string {
  const counts = new Map<string, number>();
  for (const o of objects) counts.set(o.class, (counts.get(o.class) ?? 0) + 1);
  const phrases = [...counts.entries()].map(([cls, n]) => (n > 1 ? `${n} ${pluralize(cls)}` : `a ${cls}`));
  if (phrases.length <= 1) return phrases[0] ?? 'nothing';
  return phrases.slice(0, -1).join(', ') + ' and ' + phrases[phrases.length - 1];
}

function pluralize(word: string): string {
  if (/(s|ch|sh|x)$/.test(word)) return word + 'es';
  if (/y$/.test(word)) return word.slice(0, -1) + 'ies';
  return word + 's';
}

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** Clean up OCR output: join hyphenated line breaks, collapse whitespace, drop 1-char noise lines. */
export function cleanOcrText(raw: string): string {
  return raw
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 1)
    .join(' ')
    .replace(/-\s+([a-z])/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .trim();
}
