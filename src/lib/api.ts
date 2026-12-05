/**
 * Configurable API and WebSocket URL resolution for desktop, LAN mobile testing,
 * and HTTPS production deployments. Never hardcodes localhost.
 */

const rawApiBase = (import.meta.env.VITE_API_BASE_URL as string | undefined)?.trim() ?? '';
const rawWsBase = (import.meta.env.VITE_WS_BASE_URL as string | undefined)?.trim() ?? '';

function normalizeHttpBase(base: string): string {
  if (!base) return '';
  let clean = base.replace(/\/+$/, '');
  if (typeof window !== 'undefined' && window.location.protocol === 'https:' && clean.startsWith('http://')) {
    clean = 'https://' + clean.slice('http://'.length);
  }
  return clean;
}

function normalizeWsBase(base: string): string {
  if (!base) return '';
  let clean = base.replace(/\/+$/, '');
  if (typeof window !== 'undefined' && window.location.protocol === 'https:' && clean.startsWith('ws://')) {
    clean = 'wss://' + clean.slice('ws://'.length);
  }
  return clean;
}

export function getApiBaseUrl(): string {
  return normalizeHttpBase(rawApiBase);
}

export function apiUrl(path: string): string {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const base = getApiBaseUrl();
  return base ? `${base}${normalizedPath}` : normalizedPath;
}

export function getWsUrl(path: string): string {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const configured = normalizeWsBase(rawWsBase);
  if (configured) {
    return `${configured}${normalizedPath}`;
  }
  if (rawApiBase) {
    const httpBase = normalizeHttpBase(rawApiBase);
    if (httpBase.startsWith('https://')) {
      return `wss://${httpBase.slice('https://'.length)}${normalizedPath}`;
    }
    if (httpBase.startsWith('http://')) {
      return `ws://${httpBase.slice('http://'.length)}${normalizedPath}`;
    }
  }
  const proto = typeof window !== 'undefined' && window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const host = typeof window !== 'undefined' ? window.location.host : '';
  return `${proto}//${host}${normalizedPath}`;
}

export async function apiFetch(
  path: string,
  init: RequestInit = {},
  timeoutMs = 15000
): Promise<Response> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    throw new Error('You appear to be offline. Connect to the network to reach the NaviVision AI backend.');
  }
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(apiUrl(path), {
      ...init,
      signal: init.signal ?? controller.signal,
    });
    return res;
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new Error('Request timed out while waiting for the NaviVision backend.');
    }
    throw new Error('Cannot reach the NaviVision backend. Check your network connection and server status.');
  } finally {
    window.clearTimeout(timer);
  }
}
