import { useCallback, useEffect, useRef, useState } from 'react';
import {
  attachCameraBackgroundRelease,
  captureVideoDataUrl,
  captureVideoJpegBlob,
  getOffscreenCanvas,
  hasTorchSupport,
  openCameraStream,
  setTorchEnabled,
  stopCameraStream,
} from '../lib/camera';

export interface UseCameraStreamOptions {
  defaultFacing?: 'environment' | 'user';
  onBeforeStart?: () => void;
  onDisconnected?: () => void;
  onStop?: () => void;
}

/**
 * Shared lifecycle hook for privacy-first camera views:
 * manages stream open/stop, facing flip, flashlight torch toggle,
 * lazy offscreen capture canvas, and automatic track release on background/unmount.
 */
export function useCameraStream(options: UseCameraStreamOptions = {}) {
  const { defaultFacing = 'environment', onBeforeStart, onDisconnected, onStop } = options;

  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const [cameraOn, setCameraOn] = useState(false);
  const [facing, setFacing] = useState<'environment' | 'user'>(defaultFacing);
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);

  const onBeforeStartRef = useRef(onBeforeStart);
  const onDisconnectedRef = useRef(onDisconnected);
  const onStopRef = useRef(onStop);
  onBeforeStartRef.current = onBeforeStart;
  onDisconnectedRef.current = onDisconnected;
  onStopRef.current = onStop;

  const stopCamera = useCallback(() => {
    stopCameraStream(streamRef.current, videoRef.current);
    streamRef.current = null;
    setCameraOn(false);
    setTorchSupported(false);
    setTorchOn(false);
    onStopRef.current?.();
  }, []);

  useEffect(() => {
    const videoEl = videoRef.current;
    const detach = attachCameraBackgroundRelease(stopCamera);
    return () => {
      detach();
      stopCameraStream(streamRef.current, videoEl);
      streamRef.current = null;
      onStopRef.current?.();
    };
  }, [stopCamera]);

  const startCamera = useCallback(
    async (overrideFacing?: 'environment' | 'user'): Promise<boolean> => {
      onBeforeStartRef.current?.();
      setCameraError(null);
      const targetFacing = overrideFacing ?? facing;
      try {
        stopCameraStream(streamRef.current, videoRef.current);
        const stream = await openCameraStream(targetFacing, () => {
          onDisconnectedRef.current?.();
          stopCamera();
        });
        streamRef.current = stream;
        setTorchSupported(hasTorchSupport(stream));
        setTorchOn(false);
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
        }
        setCameraOn(true);
        return true;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Camera access unavailable.';
        setCameraOn(false);
        setCameraError(msg);
        return false;
      }
    },
    [facing, stopCamera]
  );

  const flipCamera = useCallback(() => {
    const next = facing === 'environment' ? 'user' : 'environment';
    setFacing(next);
    if (cameraOn) {
      void startCamera(next);
    }
    return next;
  }, [cameraOn, facing, startCamera]);

  const toggleTorch = useCallback(async () => {
    const next = !torchOn;
    const ok = await setTorchEnabled(streamRef.current, next);
    if (ok) setTorchOn(next);
  }, [torchOn]);

  const captureBlob = useCallback(
    (maxDim = 720, quality = 0.78): Promise<Blob | null> => {
      if (!videoRef.current) return Promise.resolve(null);
      return captureVideoJpegBlob(videoRef.current, getOffscreenCanvas(canvasRef), maxDim, quality);
    },
    []
  );

  const captureDataUrl = useCallback((maxDim = 640, quality = 0.75): string | null => {
    if (!videoRef.current) return null;
    return captureVideoDataUrl(videoRef.current, getOffscreenCanvas(canvasRef), maxDim, quality);
  }, []);

  return {
    videoRef,
    streamRef,
    canvasRef,
    cameraOn,
    facing,
    setFacing,
    torchSupported,
    torchOn,
    cameraError,
    setCameraError,
    startCamera,
    stopCamera,
    flipCamera,
    toggleTorch,
    captureBlob,
    captureDataUrl,
  };
}
