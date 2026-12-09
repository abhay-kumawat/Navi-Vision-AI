/**
 * Shared privacy-first mobile & desktop camera helpers for NaviVision AI.
 * - Prefers rear smartphone camera (`facingMode: "environment"`).
 * - Supports Torch / Flashlight via feature detection (`capabilities.torch`).
 * - Releases all MediaStream tracks on stop, unmount, or backgrounding.
 */

export async function openCameraStream(
  facing: 'environment' | 'user' = 'environment',
  onDisconnected?: () => void
): Promise<MediaStream> {
  if (
    !window.isSecureContext &&
    location.hostname !== 'localhost' &&
    location.hostname !== '127.0.0.1'
  ) {
    throw new Error('Mobile browsers require HTTPS for camera access. Open the HTTPS app URL.');
  }
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error('Camera API is unavailable in this browser. Use the photo capture fallback below.');
  }

  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: { ideal: facing },
        width: { ideal: 1280 },
        height: { ideal: 720 },
      },
      audio: false,
    });
  } catch {
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
    } catch (err) {
      const name = err instanceof DOMException ? err.name : '';
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        throw new Error('Camera permission denied. Allow camera access in browser settings or upload a photo.');
      }
      if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
        throw new Error('No camera device found on this device.');
      }
      if (name === 'NotReadableError' || name === 'TrackStartError') {
        throw new Error('Camera is already in use by another app or browser tab.');
      }
      throw new Error('Could not start camera on this browser.');
    }
  }

  if (onDisconnected) {
    for (const track of stream.getVideoTracks()) {
      track.onended = () => onDisconnected();
    }
  }

  return stream;
}

export function stopCameraStream(stream: MediaStream | null, videoEl?: HTMLVideoElement | null): void {
  if (stream) {
    stream.getTracks().forEach((t) => {
      t.onended = null;
      t.stop();
    });
  }
  if (videoEl) {
    videoEl.srcObject = null;
  }
}

export function hasTorchSupport(stream: MediaStream | null): boolean {
  if (!stream) return false;
  const track = stream.getVideoTracks()[0];
  if (!track || typeof track.getCapabilities !== 'function') return false;
  try {
    const caps = track.getCapabilities() as MediaTrackCapabilities & { torch?: boolean };
    return Boolean(caps?.torch);
  } catch {
    return false;
  }
}

export async function setTorchEnabled(stream: MediaStream | null, enabled: boolean): Promise<boolean> {
  if (!hasTorchSupport(stream) || !stream) return false;
  const track = stream.getVideoTracks()[0];
  try {
    await track.applyConstraints({
      advanced: [{ torch: enabled } as MediaTrackConstraintSet],
    });
    return true;
  } catch {
    return false;
  }
}

/**
 * Automatically release active camera tracks if the user switches apps,
 * locks their phone, or navigates away from the page.
 */
export function attachCameraBackgroundRelease(onRelease: () => void): () => void {
  const onVis = () => {
    if (document.visibilityState === 'hidden') {
      onRelease();
    }
  };
  const onPageHide = () => onRelease();
  document.addEventListener('visibilitychange', onVis);
  window.addEventListener('pagehide', onPageHide);
  return () => {
    document.removeEventListener('visibilitychange', onVis);
    window.removeEventListener('pagehide', onPageHide);
  };
}

export function getOffscreenCanvas(ref: { current: HTMLCanvasElement | null }): HTMLCanvasElement {
  if (!ref.current) {
    ref.current = document.createElement('canvas');
  }
  return ref.current;
}

export function captureVideoJpegBlob(
  video: HTMLVideoElement,
  canvas: HTMLCanvasElement,
  maxDim = 720,
  quality = 0.78
): Promise<Blob | null> {
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  if (!vw || !vh || video.readyState < 2) return Promise.resolve(null);

  const scale = Math.min(1, maxDim / Math.max(vw, vh));
  const cw = Math.max(160, Math.round(vw * scale));
  const ch = Math.max(120, Math.round(vh * scale));
  canvas.width = cw;
  canvas.height = ch;
  const ctx = canvas.getContext('2d');
  if (!ctx) return Promise.resolve(null);
  ctx.drawImage(video, 0, 0, cw, ch);

  return new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
}

export function captureVideoDataUrl(
  video: HTMLVideoElement,
  canvas: HTMLCanvasElement,
  maxDim = 640,
  quality = 0.75
): string | null {
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  if (!vw || !vh || video.readyState < 2) return null;

  const scale = Math.min(1, maxDim / Math.max(vw, vh));
  const cw = Math.max(160, Math.round(vw * scale));
  const ch = Math.max(120, Math.round(vh * scale));
  canvas.width = cw;
  canvas.height = ch;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.drawImage(video, 0, 0, cw, ch);
  return canvas.toDataURL('image/jpeg', quality);
}
