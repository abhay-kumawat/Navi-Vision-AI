import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BookmarkPlus,
  Box,
  Camera,
  CameraOff,
  Check,
  ChevronDown,
  ChevronUp,
  Download,
  Eye,
  Filter,
  Flashlight,
  Gauge,
  Hash,
  Pause,
  Play,
  Radio,
  RefreshCw,
  Repeat,
  Route,
  Search,
  ShieldCheck,
  Sliders,
  Square,
  SwitchCamera,
  Tag,
  Trash2,
  Upload,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type {
  BackendModelStatus,
  LiveActivityEvent,
  LiveDetectionMessage,
  LiveTrackedObject,
  ObjectCategoryModeId,
  ObjectCategoryModeMeta,
  VoiceAnnouncementMode,
} from '../types';
import { apiFetch, getWsUrl } from '../lib/api';
import {
  attachCameraBackgroundRelease,
  captureVideoJpegBlob,
  getOffscreenCanvas,
  hasTorchSupport,
  openCameraStream,
  setTorchEnabled,
  stopCameraStream,
} from '../lib/camera';
import { capitalize, pluralize } from '../lib/context';
import { speak, stopSpeech, unlockSpeech } from '../lib/speech';

type CameraUiState =
  | 'Camera Off'
  | 'Waiting for Camera'
  | 'Camera Active'
  | 'Detection Running'
  | 'Processing Frame'
  | 'Detection Error';

const IMPORTANT_CLASSES = new Set([
  'person', 'bicycle', 'car', 'motorcycle', 'bus', 'truck', 'scooter', 'dog', 'cat',
  'chair', 'table', 'sofa', 'bed', 'door', 'stairs', 'laptop', 'mobile phone',
  'smartphone', 'water bottle', 'bottle', 'keys', 'wallet', 'spectacles', 'backpack',
  'handbag', 'traffic light', 'road sign', 'knife', 'gas stove', 'medicine box',
  'medicine bottle', 'first aid kit',
]);

const PERSONAL_BELONGING_PHRASES = new Set([
  'keys', 'wallet', 'mobile phone', 'smartphone', 'laptop', 'water bottle',
  'spectacles', 'glasses', 'backpack', 'handbag', 'purse', 'wristwatch', 'id card',
]);

const DEFAULT_MODES: ObjectCategoryModeMeta[] = [
  { id: 'everyday', name: 'Everyday Mode', description: 'Household, electronics, personal & kitchen items', object_count: 60, sample_objects: ['person', 'mobile phone', 'keys', 'wallet', 'water bottle', 'laptop'], all_objects: [] },
  { id: 'home', name: 'Home Mode', description: 'Furniture, fixtures & appliances', object_count: 21, sample_objects: ['chair', 'table', 'sofa', 'bed', 'door', 'lamp'], all_objects: [] },
  { id: 'study', name: 'Study Mode', description: 'Books, notebooks, stationery & laptops', object_count: 25, sample_objects: ['book', 'notebook', 'pen', 'laptop', 'calculator'], all_objects: [] },
  { id: 'kitchen', name: 'Kitchen Mode', description: 'Food, utensils, containers & appliances', object_count: 29, sample_objects: ['cup', 'mug', 'bottle', 'plate', 'spoon', 'knife'], all_objects: [] },
  { id: 'personal', name: 'Personal Belongings', description: 'Keys, wallet, phone, bags & wearables', object_count: 29, sample_objects: ['keys', 'wallet', 'mobile phone', 'spectacles', 'backpack'], all_objects: [] },
  { id: 'travel', name: 'Travel Mode', description: 'Vehicles, signboards, stairs & transit', object_count: 21, sample_objects: ['car', 'bus', 'motorcycle', 'stairs', 'road sign'], all_objects: [] },
  { id: 'healthcare', name: 'Healthcare Mode', description: 'Medicine boxes, bottles & first aid', object_count: 13, sample_objects: ['medicine box', 'medicine bottle', 'first aid kit'], all_objects: [] },
  { id: 'custom', name: 'Custom Search', description: 'Search any specific everyday object', object_count: 0, sample_objects: [], all_objects: [] },
];

const QUICK_CUSTOM_QUERIES = ['keys', 'wallet', 'mobile phone', 'water bottle', 'spectacles', 'laptop', 'earphones', 'medicine bottle'];

function matchesCategoryFilter(obj: LiveTrackedObject, filterVal: string): boolean {
  if (filterVal === 'all') return true;
  if (filterVal.startsWith('cat:')) {
    return (obj.category ?? 'custom') === filterVal.slice(4);
  }
  return obj.class_name === filterVal;
}

function formatClock(date = new Date()): string {
  return date.toLocaleTimeString([], { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function computeVideoRenderRect(
  containerW: number,
  containerH: number,
  videoW: number,
  videoH: number
) {
  if (!videoW || !videoH || !containerW || !containerH) {
    return { offsetX: 0, offsetY: 0, drawW: containerW, drawH: containerH };
  }
  const scale = Math.min(containerW / videoW, containerH / videoH);
  const drawW = videoW * scale;
  const drawH = videoH * scale;
  const offsetX = (containerW - drawW) / 2;
  const offsetY = (containerH - drawH) / 2;
  return { offsetX, offsetY, drawW, drawH };
}

export default function LiveObjectMonitor({
  onCameraActivated,
}: {
  onCameraActivated?: () => void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const overlayCanvasRef = useRef<HTMLCanvasElement>(null);
  const captureCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const timerRef = useRef<number | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const reconnectAttemptRef = useRef(0);
  const inFlightRef = useRef(false);
  const streamRef = useRef<MediaStream | null>(null);
  const cameraOnRef = useRef(false);

  const isNarrowMobile = typeof window !== 'undefined' && window.innerWidth < 640;

  const [uiState, setUiState] = useState<CameraUiState>('Camera Off');
  const [cameraOn, setCameraOn] = useState(false);
  const [paused, setPaused] = useState(false);
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [mobileSheetOpen, setMobileSheetOpen] = useState(false);

  const [modelStatus, setModelStatus] = useState<BackendModelStatus>({
    status: 'loading',
    loaded: false,
    model: null,
    runtime: 'onnxruntime',
    device: 'CPU',
    providers: [],
    class_count: 0,
    classes: [],
    load_ms: null,
    error: null,
    tracker: 'ByteTrack',
  });

  const [showBoxes, setShowBoxes] = useState(true);
  const [showLabels, setShowLabels] = useState(true);
  const [showTrackIds, setShowTrackIds] = useState(true);
  const [showTrails, setShowTrails] = useState(true);
  const [voiceMode, setVoiceMode] = useState<VoiceAnnouncementMode>('all');
  const [voiceMuted, setVoiceMuted] = useState(false);

  // Mobile-friendly defaults (320px/5 FPS on narrow phones, 480px/6 FPS on desktop)
  const [targetFps, setTargetFps] = useState(() => (isNarrowMobile ? 5 : 6));
  const [imgSize, setImgSize] = useState(() => (isNarrowMobile ? 320 : 480));
  const [confThresh, setConfThresh] = useState(0.3);
  const [cooldownSec, setCooldownSec] = useState(4);

  const [detections, setDetections] = useState<LiveTrackedObject[]>([]);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [processingFps, setProcessingFps] = useState(0);
  const [inferenceMs, setInferenceMs] = useState<number | null>(null);
  const [uniqueTrackCount, setUniqueTrackCount] = useState(0);
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [activeMode, setActiveMode] = useState<ObjectCategoryModeId>('everyday');
  const [customQueryInput, setCustomQueryInput] = useState('keys, wallet, water bottle');
  const [activeCustomQueries, setActiveCustomQueries] = useState<string[]>(['keys', 'wallet', 'water bottle']);
  const [detectionSource, setDetectionSource] = useState<'open_vocabulary' | 'coco'>('coco');
  const [recognitionNote, setRecognitionNote] = useState<string | null>(null);
  const [unsupportedNotice, setUnsupportedNotice] = useState<string[]>([]);
  const [savedTrackId, setSavedTrackId] = useState<number | null>(null);
  const [memoryToast, setMemoryToast] = useState<string | null>(null);
  const [activityLog, setActivityLog] = useState<LiveActivityEvent[]>([]);
  const [lastAnnouncement, setLastAnnouncement] = useState('');

  const prevTracksRef = useRef<Map<number, { className: string; position: string; movement: string }>>(new Map());
  const prevCountsRef = useRef<Record<string, number>>({});
  const lastSpokeAtRef = useRef(0);
  const lastAnnouncementKeyRef = useRef('');
  const seenSessionIdsRef = useRef<Set<number>>(new Set());
  const liveConfigRef = useRef({ confThresh, imgSize, activeMode, activeCustomQueries });
  liveConfigRef.current = { confThresh, imgSize, activeMode, activeCustomQueries };

  const appendActivity = useCallback((text: string, kind: LiveActivityEvent['kind']) => {
    const id =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    setActivityLog((prev) => [
      { id, time: formatClock(), text, kind },
      ...prev.slice(0, 49),
    ]);
  }, []);

  const fetchModelStatus = useCallback(async () => {
    try {
      const res = await apiFetch('/api/models/status');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as BackendModelStatus;
      setModelStatus(data);
    } catch {
      setModelStatus((prev) => ({
        ...prev,
        status: 'offline',
        loaded: false,
        error: 'FastAPI detection backend is unreachable.',
      }));
    }
  }, []);

  useEffect(() => {
    void fetchModelStatus();
  }, [fetchModelStatus]);

  const drawOverlay = useCallback(
    (items: LiveTrackedObject[]) => {
      const canvas = overlayCanvasRef.current;
      const video = videoRef.current;
      if (!canvas || !video) return;

      const cw = canvas.clientWidth;
      const ch = canvas.clientHeight;
      if (cw === 0 || ch === 0) return;
      if (canvas.width !== cw || canvas.height !== ch) {
        canvas.width = cw;
        canvas.height = ch;
      }

      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.clearRect(0, 0, cw, ch);

      if (!cameraOn) return;

      const vw = video.videoWidth || 640;
      const vh = video.videoHeight || 480;
      const { offsetX, offsetY, drawW, drawH } = computeVideoRenderRect(cw, ch, vw, vh);

      const visible = items.filter((d) => matchesCategoryFilter(d, categoryFilter));

      for (const obj of visible) {
        const [nx, ny, nw, nh] = obj.bbox_norm;
        const x = offsetX + nx * drawW;
        const y = offsetY + ny * drawH;
        const w = nw * drawW;
        const h = nh * drawH;

        const isPerson = obj.class_name === 'person';
        const strokeColor = isPerson ? '#F29A4A' : '#A5B4FC';

        if (showTrails && obj.trail.length >= 2) {
          ctx.save();
          ctx.beginPath();
          obj.trail.forEach(([tx, ty], idx) => {
            const px = offsetX + tx * drawW;
            const py = offsetY + ty * drawH;
            if (idx === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
          });
          ctx.strokeStyle = isPerson ? 'rgba(242, 154, 74, 0.85)' : 'rgba(165, 180, 252, 0.85)';
          ctx.lineWidth = 2;
          ctx.stroke();

          const lastPt = obj.trail[obj.trail.length - 1];
          ctx.fillStyle = strokeColor;
          ctx.beginPath();
          ctx.arc(offsetX + lastPt[0] * drawW, offsetY + lastPt[1] * drawH, 3.5, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }

        if (showBoxes) {
          ctx.strokeStyle = strokeColor;
          ctx.lineWidth = 2;
          ctx.strokeRect(x, y, w, h);

          const tick = Math.min(12, Math.max(6, Math.min(w, h) * 0.18));
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.moveTo(x, y + tick);
          ctx.lineTo(x, y);
          ctx.lineTo(x + tick, y);
          ctx.moveTo(x + w - tick, y);
          ctx.lineTo(x + w, y);
          ctx.lineTo(x + w, y + tick);
          ctx.moveTo(x, y + h - tick);
          ctx.lineTo(x, y + h);
          ctx.lineTo(x + tick, y + h);
          ctx.moveTo(x + w - tick, y + h);
          ctx.lineTo(x + w, y + h);
          ctx.lineTo(x + w, y + h - tick);
          ctx.stroke();
        }

        if (showLabels || showTrackIds) {
          const parts: string[] = [];
          if (showLabels) parts.push(obj.class_name.toUpperCase());
          if (showTrackIds) parts.push(`#${String(obj.track_id).padStart(2, '0')}`);
          if (showLabels) parts.push(`${Math.round(obj.confidence * 100)}%`);
          const caption = parts.join(' ');

          ctx.font = '600 12px ui-monospace, SFMono-Regular, Menlo, monospace';
          const padX = 7;
          const textW = ctx.measureText(caption).width;
          const pillW = textW + padX * 2;
          const pillH = 22;
          const pillX = Math.max(offsetX, Math.min(offsetX + drawW - pillW, x));
          const pillY = y - pillH - 3 >= offsetY ? y - pillH - 3 : y + 3;

          ctx.fillStyle = isPerson ? 'rgba(242, 154, 74, 0.94)' : 'rgba(24, 35, 45, 0.92)';
          ctx.fillRect(pillX, pillY, pillW, pillH);
          ctx.strokeStyle = strokeColor;
          ctx.lineWidth = 1;
          ctx.strokeRect(pillX, pillY, pillW, pillH);

          ctx.fillStyle = isPerson ? '#101820' : '#F4F5F6';
          ctx.fillText(caption, pillX + padX, pillY + 15);
        }
      }
    },
    [cameraOn, categoryFilter, showBoxes, showLabels, showTrackIds, showTrails]
  );

  const detectionsRef = useRef<LiveTrackedObject[]>(detections);
  detectionsRef.current = detections;

  useEffect(() => {
    drawOverlay(detections);
  }, [detections, drawOverlay]);

  useEffect(() => {
    const canvas = overlayCanvasRef.current;
    if (!canvas) return;
    const ro = new ResizeObserver(() => {
      drawOverlay(detectionsRef.current);
    });
    ro.observe(canvas);
    return () => ro.disconnect();
  }, [drawOverlay]);

  const processTrackedUpdate = useCallback(
    (items: LiveTrackedObject[], nextCounts: Record<string, number>) => {
      const prevMap = prevTracksRef.current;
      const currMap = new Map<number, { className: string; position: string; movement: string }>();

      const newlyAppeared: LiveTrackedObject[] = [];
      const movedTracks: LiveTrackedObject[] = [];

      for (const d of items) {
        seenSessionIdsRef.current.add(d.track_id);
        currMap.set(d.track_id, {
          className: d.class_name,
          position: d.position,
          movement: d.movement,
        });

        const prev = prevMap.get(d.track_id);
        if (!prev) {
          newlyAppeared.push(d);
          appendActivity(
            `${capitalize(d.class_name)} #${String(d.track_id).padStart(2, '0')} detected (${d.position}).`,
            'detected'
          );
        } else if (
          d.movement !== 'Stationary' &&
          (prev.movement !== d.movement || prev.position !== d.position)
        ) {
          movedTracks.push(d);
          appendActivity(
            `${capitalize(d.class_name)} #${String(d.track_id).padStart(2, '0')} ${d.movement.toLowerCase()} (${d.position}).`,
            'moved'
          );
        }
      }

      for (const [tid, prev] of prevMap.entries()) {
        if (!currMap.has(tid)) {
          appendActivity(
            `${capitalize(prev.className)} #${String(tid).padStart(2, '0')} no longer visible.`,
            'left'
          );
        }
      }

      prevTracksRef.current = currMap;
      setUniqueTrackCount(seenSessionIdsRef.current.size);

      const prevCounts = prevCountsRef.current;
      prevCountsRef.current = nextCounts;

      if (voiceMuted || voiceMode === 'disabled') return;

      const now = Date.now();
      if (now - lastSpokeAtRef.current < cooldownSec * 1000) return;

      const matchesVoiceFilter = (d: LiveTrackedObject) =>
        voiceMode !== 'important' || Boolean(d.important) || IMPORTANT_CLASSES.has(d.class_name);

      let candidateText: string | null = null;
      let candidateKey = '';

      const newMatch = newlyAppeared.find((d) => matchesVoiceFilter(d));
      if (newMatch) {
        const cls = newMatch.class_name;
        const posLow = newMatch.position.toLowerCase();
        const posPhrase =
          posLow === 'center' ? 'near the center' : `on your ${posLow}`;
        if (PERSONAL_BELONGING_PHRASES.has(cls)) {
          candidateText = `Your ${cls} is detected ${posPhrase}.`;
        } else if (cls === 'person') {
          candidateText = `A person is detected ${posLow === 'center' ? 'in front of you' : `on your ${posLow}`}.`;
        } else {
          const article = /^[aeiou]/i.test(cls) ? 'An' : 'A';
          candidateText = `${article} ${cls} is detected ${posPhrase}.`;
        }
        candidateKey = `new:${cls}:${newMatch.position}`;
      } else if (voiceMode !== 'new') {
        for (const [cls, count] of Object.entries(nextCounts)) {
          const matchingItem = items.find((d) => d.class_name === cls);
          if (matchingItem && !matchesVoiceFilter(matchingItem)) continue;
          const oldCount = prevCounts[cls] ?? 0;
          if (count !== oldCount && count >= 2) {
            const numWord = count === 2 ? 'Two' : String(count);
            candidateText = `${numWord} ${pluralize(cls)} are visible in front of you.`;
            candidateKey = `count:${cls}:${count}`;
            break;
          }
        }
        if (!candidateText) {
          const movedMatch = movedTracks.find((d) => matchesVoiceFilter(d));
          if (movedMatch) {
            candidateText = `${capitalize(movedMatch.class_name)} moved to the ${movedMatch.position.toLowerCase()}.`;
            candidateKey = `pos:${movedMatch.track_id}:${movedMatch.position}`;
          }
        }
      }

      if (candidateText && candidateKey !== lastAnnouncementKeyRef.current) {
        lastSpokeAtRef.current = now;
        lastAnnouncementKeyRef.current = candidateKey;
        setLastAnnouncement(candidateText);
        speak(candidateText);
      }
    },
    [appendActivity, cooldownSec, voiceMode, voiceMuted]
  );

  useEffect(() => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(
        JSON.stringify({
          type: 'config',
          conf: confThresh,
          imgsz: imgSize,
          detect_mode: activeMode,
          custom_queries: activeCustomQueries,
        })
      );
    }
  }, [activeCustomQueries, activeMode, confThresh, imgSize]);

  const closeSocket = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (reconnectTimerRef.current !== null) {
      window.clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    inFlightRef.current = false;
    if (wsRef.current) {
      wsRef.current.close();
      wsRef.current = null;
    }
  }, []);

  const stopMonitoring = useCallback(() => {
    cameraOnRef.current = false;
    closeSocket();
    stopCameraStream(streamRef.current, videoRef.current);
    streamRef.current = null;
    setCameraOn(false);
    setPaused(false);
    setTorchSupported(false);
    setTorchOn(false);
    setUiState('Camera Off');
    setDetections([]);
    setCounts({});
    setProcessingFps(0);
    setInferenceMs(null);
    prevTracksRef.current.clear();
    prevCountsRef.current = {};
    stopSpeech();

    const canvas = overlayCanvasRef.current;
    if (canvas) {
      const ctx = canvas.getContext('2d');
      ctx?.clearRect(0, 0, canvas.width, canvas.height);
    }
    appendActivity('Camera monitoring stopped.', 'system');
  }, [appendActivity, closeSocket]);

  useEffect(() => {
    const videoEl = videoRef.current;
    const detach = attachCameraBackgroundRelease(stopMonitoring);
    return () => {
      detach();
      cameraOnRef.current = false;
      if (timerRef.current !== null) window.clearInterval(timerRef.current);
      if (reconnectTimerRef.current !== null) window.clearTimeout(reconnectTimerRef.current);
      wsRef.current?.close();
      stopCameraStream(streamRef.current, videoEl);
      streamRef.current = null;
      stopSpeech();
    };
  }, [stopMonitoring]);

  const connectWebSocket = useCallback(() => {
    closeSocket();
    const ws = new WebSocket(getWsUrl('/ws/live-detection'));
    wsRef.current = ws;

    ws.onopen = () => {
      reconnectAttemptRef.current = 0;
      setErrorMsg(null);
      const cfg = liveConfigRef.current;
      ws.send(
        JSON.stringify({
          type: 'config',
          conf: cfg.confThresh,
          imgsz: cfg.imgSize,
          detect_mode: cfg.activeMode,
          custom_queries: cfg.activeCustomQueries,
          reset_tracker: true,
        })
      );
      setUiState((prev) => (prev === 'Camera Off' ? prev : 'Detection Running'));
    };

    ws.onmessage = (event) => {
      inFlightRef.current = false;
      try {
        const msg = JSON.parse(event.data as string) as LiveDetectionMessage;
        if (msg.type === 'status') {
          if (msg.status === 'missing_weights' || msg.status === 'error') {
            setUiState('Detection Error');
            setErrorMsg(msg.message ?? 'YOLO model weights are not ready.');
          }
          return;
        }
        if (msg.type === 'error') {
          setUiState('Detection Error');
          setErrorMsg(msg.message ?? 'Detection error occurred.');
          return;
        }
        if (msg.type === 'detections') {
          const items = msg.detections ?? [];
          const nextCounts = msg.counts ?? {};
          setDetections(items);
          setCounts(nextCounts);
          if (msg.detection_source) setDetectionSource(msg.detection_source);
          setRecognitionNote(msg.recognition_message ?? null);
          setUnsupportedNotice(msg.unsupported_requested ?? []);
          if (typeof msg.processing_fps === 'number') setProcessingFps(msg.processing_fps);
          if (typeof msg.inference_ms === 'number') setInferenceMs(msg.inference_ms);
          setUiState((curr) => (curr === 'Processing Frame' ? 'Detection Running' : curr));
          processTrackedUpdate(items, nextCounts);
        }
      } catch {
        // ignore
      }
    };

    ws.onerror = () => {
      inFlightRef.current = false;
      setUiState('Detection Error');
      setErrorMsg('WebSocket disconnected. Reconnecting...');
    };

    ws.onclose = () => {
      inFlightRef.current = false;
      if (cameraOnRef.current && navigator.onLine) {
        const delay = Math.min(8000, 1000 * 2 ** reconnectAttemptRef.current);
        reconnectAttemptRef.current += 1;
        reconnectTimerRef.current = window.setTimeout(() => {
          if (cameraOnRef.current) connectWebSocket();
        }, delay);
      }
    };
  }, [closeSocket, processTrackedUpdate]);

  useEffect(() => {
    if (!cameraOn || paused) {
      if (timerRef.current !== null) {
        window.clearInterval(timerRef.current);
        timerRef.current = null;
      }
      return;
    }

    const intervalMs = Math.max(60, Math.round(1000 / targetFps));
    timerRef.current = window.setInterval(() => {
      const ws = wsRef.current;
      const video = videoRef.current;
      if (!ws || ws.readyState !== WebSocket.OPEN || !video || video.readyState < 2) return;
      if (inFlightRef.current) return;

      inFlightRef.current = true;
      setUiState('Processing Frame');
      const maxCap = Math.min(720, Math.max(imgSize, 480));
      void captureVideoJpegBlob(video, getOffscreenCanvas(captureCanvasRef), maxCap, 0.7).then((blob) => {
        if (!blob || !wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) {
          inFlightRef.current = false;
          return;
        }
        wsRef.current.send(blob);
      });
    }, intervalMs);

    return () => {
      if (timerRef.current !== null) {
        window.clearInterval(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [cameraOn, imgSize, paused, targetFps]);

  const startMonitoring = async (overrideFacing?: 'environment' | 'user') => {
    unlockSpeech();
    onCameraActivated?.();
    setErrorMsg(null);
    setUiState('Waiting for Camera');

    const desiredFacing = overrideFacing ?? facingMode;
    try {
      stopCameraStream(streamRef.current, videoRef.current);
      const stream = await openCameraStream(desiredFacing, () => {
        setErrorMsg('Camera disconnected.');
        stopMonitoring();
      });

      streamRef.current = stream;
      setTorchSupported(hasTorchSupport(stream));
      setTorchOn(false);

      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => {});
      }

      cameraOnRef.current = true;
      setCameraOn(true);
      setPaused(false);
      setUiState('Camera Active');
      seenSessionIdsRef.current.clear();
      prevTracksRef.current.clear();
      prevCountsRef.current = {};
      appendActivity(
        overrideFacing
          ? `Switched to ${desiredFacing === 'environment' ? 'rear' : 'front'} camera.`
          : 'Live camera monitoring started.',
        'system'
      );
      connectWebSocket();
    } catch (err) {
      cameraOnRef.current = false;
      setCameraOn(false);
      setUiState('Detection Error');
      setErrorMsg(err instanceof Error ? err.message : 'Could not open camera.');
    }
  };

  const handlePhotoFallback = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    unlockSpeech();
    setErrorMsg(null);
    try {
      const form = new FormData();
      form.append('file', file);
      form.append('conf', String(confThresh));
      form.append('imgsz', String(imgSize));
      form.append('track', 'true');
      form.append('mode', activeMode);
      if (activeMode === 'custom' && activeCustomQueries.length > 0) {
        form.append('custom_queries', activeCustomQueries.join(', '));
      }
      const res = await apiFetch('/api/detect', { method: 'POST', body: form });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as {
        detections: LiveTrackedObject[];
        counts: Record<string, number>;
        inference_ms: number;
        detection_source?: 'open_vocabulary' | 'coco';
        recognition_message?: string | null;
        unsupported_requested?: string[];
      };
      setDetections(data.detections ?? []);
      setCounts(data.counts ?? {});
      setInferenceMs(data.inference_ms);
      if (data.detection_source) setDetectionSource(data.detection_source);
      setRecognitionNote(data.recognition_message ?? null);
      setUnsupportedNotice(data.unsupported_requested ?? []);
      setMobileSheetOpen(true);
      if (data.detections.length > 0 && !voiceMuted && voiceMode !== 'disabled') {
        const names = data.detections.slice(0, 3).map((d) => d.class_name).join(', ');
        speak(`Detected ${names}.`);
      } else if (data.detections.length === 0 && !voiceMuted && voiceMode !== 'disabled') {
        speak('Object not confidently recognized.');
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Photo detection failed.');
    }
  };

  const handleSwitchCamera = () => {
    const next = facingMode === 'environment' ? 'user' : 'environment';
    setFacingMode(next);
    if (cameraOn) void startMonitoring(next);
  };

  const toggleTorch = async () => {
    const next = !torchOn;
    const ok = await setTorchEnabled(streamRef.current, next);
    if (ok) setTorchOn(next);
  };

  const handleTogglePause = () => {
    setPaused((prev) => {
      const next = !prev;
      setUiState(next ? 'Camera Active' : 'Detection Running');
      appendActivity(next ? 'Detection paused.' : 'Detection resumed.', 'system');
      return next;
    });
  };

  const handleCaptureSnapshot = () => {
    const video = videoRef.current;
    const overlay = overlayCanvasRef.current;
    if (!video || !cameraOn || video.readyState < 2) return;

    const snap = document.createElement('canvas');
    snap.width = video.videoWidth || 640;
    snap.height = video.videoHeight || 480;
    const ctx = snap.getContext('2d');
    if (!ctx) return;

    ctx.drawImage(video, 0, 0, snap.width, snap.height);
    if (overlay && overlay.width > 0 && overlay.height > 0) {
      const { offsetX, offsetY, drawW, drawH } = computeVideoRenderRect(
        overlay.width,
        overlay.height,
        snap.width,
        snap.height
      );
      if (drawW > 0 && drawH > 0) {
        ctx.drawImage(overlay, offsetX, offsetY, drawW, drawH, 0, 0, snap.width, snap.height);
      }
    }

    const a = document.createElement('a');
    a.href = snap.toDataURL('image/png');
    a.download = `navivision-snapshot-${Date.now()}.png`;
    a.click();
    appendActivity('Snapshot captured and downloaded.', 'system');
  };

  const handleRepeatAnnouncement = () => {
    unlockSpeech();
    if (lastAnnouncement) speak(lastAnnouncement);
    else if (detections.length > 0) {
      const first = detections[0];
      const phrase = `${capitalize(first.class_name)} detected near the ${first.position.toLowerCase()}.`;
      setLastAnnouncement(phrase);
      speak(phrase);
    }
  };

  const availableModes = useMemo(
    () => (modelStatus.modes && modelStatus.modes.length > 0 ? modelStatus.modes : DEFAULT_MODES),
    [modelStatus.modes]
  );

  const handleSelectMode = (modeId: ObjectCategoryModeId) => {
    setActiveMode(modeId);
    setCategoryFilter('all');
    setUnsupportedNotice([]);
    const label = availableModes.find((m) => m.id === modeId)?.name ?? modeId;
    appendActivity(`Switched detection mode to ${label}.`, 'system');
  };

  const applyCustomSearch = () => {
    const parsed = customQueryInput
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    setActiveCustomQueries(parsed);
    setActiveMode('custom');
    setCategoryFilter('all');
    if (parsed.length > 0) {
      appendActivity(`Custom search enabled for: ${parsed.join(', ')}.`, 'system');
    }
  };

  const handleRememberObject = async (obj: LiveTrackedObject) => {
    try {
      let snapshotB64: string | null = null;
      const video = videoRef.current;
      if (video && cameraOn && video.readyState >= 2) {
        const snap = getOffscreenCanvas(captureCanvasRef);
        const w = Math.min(480, video.videoWidth || 480);
        const h = Math.round(((video.videoHeight || 360) / Math.max(1, video.videoWidth || 480)) * w);
        snap.width = w;
        snap.height = h;
        snap.getContext('2d')?.drawImage(video, 0, 0, w, h);
        snapshotB64 = snap.toDataURL('image/jpeg', 0.7);
      }

      const scene = `${capitalize(obj.class_name)} observed at ${obj.position} (${activeMode} mode).`;
      const res = await apiFetch('/api/memory/save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          object: obj.class_name,
          position: obj.position,
          scene,
          user_label: activeMode === 'custom' ? 'custom search' : activeMode,
          snapshot_b64: snapshotB64,
          confidence: obj.confidence,
        }),
      });
      if (!res.ok) throw new Error('Save failed');
      setSavedTrackId(obj.track_id);
      setMemoryToast(`Saved "${obj.class_name}" (${obj.position}) to Find My Things.`);
      appendActivity(`Saved ${obj.class_name} location (${obj.position}) to Personal Memory.`, 'system');
      window.setTimeout(() => {
        setSavedTrackId((curr) => (curr === obj.track_id ? null : curr));
        setMemoryToast(null);
      }, 2800);
    } catch {
      setErrorMsg('Could not save object observation to memory.');
    }
  };

  const filteredDetections = useMemo(
    () => detections.filter((d) => matchesCategoryFilter(d, categoryFilter)),
    [categoryFilter, detections]
  );

  const avgConfidence = useMemo(() => {
    if (detections.length === 0) return null;
    const sum = detections.reduce((acc, d) => acc + d.confidence, 0);
    return Math.round((sum / detections.length) * 100);
  }, [detections]);

  const availableCategories = useMemo(() => {
    const domains = new Set<string>();
    const labels = new Set<string>(Object.keys(counts));
    for (const d of detections) {
      labels.add(d.class_name);
      if (d.category) domains.add(d.category);
    }
    return [
      'all',
      ...Array.from(domains).sort().map((c) => `cat:${c}`),
      ...Array.from(labels).sort(),
    ];
  }, [counts, detections]);

  return (
    <div className="space-y-4">
      {/* Header Banner */}
      <div className="rounded-2xl border border-white/[0.08] bg-[#18232D] px-4 sm:px-5 py-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.18em] text-[#F29A4A]">
            <Radio className="w-3.5 h-3.5" />
            Everyday Object Intelligence · Live CCTV Tracker
          </div>
          <h3 className="text-lg sm:text-xl font-bold text-[#F4F5F6] mt-0.5">
            NaviVision Live Object Monitor
          </h3>
          <p className="text-xs sm:text-sm text-[#AAB6BF]">
            See everyday objects, track movement, filter by environment mode, and save to Find My Things.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#101820] border border-white/10 text-[#AAB6BF]">
            <Eye className="w-3.5 h-3.5 text-[#A5B4FC]" />
            {detectionSource === 'open_vocabulary' || modelStatus.open_vocab_loaded
              ? 'YOLO-World Open-Vocab'
              : modelStatus.open_vocab_status === 'available_lazy'
                ? 'Open-Vocab Ready (Lazy)'
                : 'COCO 80 Fallback'}
          </span>
          <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#101820] border border-white/10 text-[#AAB6BF]">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
            No continuous video stored
          </span>
          <button
            type="button"
            onClick={() => void fetchModelStatus()}
            className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#101820] border border-white/10 hover:border-[#F29A4A]/50 text-[#F4F5F6]"
          >
            <RefreshCw className="w-3.5 h-3.5 text-[#F29A4A]" />
            Sync Backend
          </button>
        </div>
      </div>

      {/* Category Mode Selector & Custom Object Search */}
      <div className="rounded-2xl border border-white/[0.08] bg-[#18232D] p-3.5 sm:p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-bold uppercase tracking-[0.14em] text-[#F29A4A]">
            Object Category Mode
          </span>
          <span className="text-[11px] text-[#AAB6BF]">
            {availableModes.find((m) => m.id === activeMode)?.description}
          </span>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {availableModes.map((m) => {
            const active = activeMode === m.id;
            return (
              <button
                key={m.id}
                type="button"
                onClick={() => handleSelectMode(m.id)}
                className={`min-h-[36px] px-3 py-1.5 rounded-xl border text-xs font-medium transition-colors ${
                  active
                    ? 'border-[#F29A4A] bg-[#F29A4A]/20 text-[#F29A4A]'
                    : 'border-white/10 bg-[#101820] text-[#AAB6BF] hover:text-[#F4F5F6]'
                }`}
              >
                {m.name}
              </button>
            );
          })}
        </div>

        <div className="flex flex-col sm:flex-row gap-2">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-[#AAB6BF] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={customQueryInput}
              onChange={(e) => setCustomQueryInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') applyCustomSearch();
              }}
              placeholder="Custom Search (comma-separated, e.g. keys, wallet, charger)..."
              aria-label="Custom object search query"
              className="w-full min-h-[42px] pl-9 pr-3 py-2 rounded-xl bg-[#101820] border border-white/10 focus:border-[#F29A4A]/60 outline-none text-xs sm:text-sm text-[#F4F5F6]"
            />
          </div>
          <button
            type="button"
            onClick={applyCustomSearch}
            className="min-h-[42px] px-4 py-2 rounded-xl bg-[#F29A4A] hover:bg-[#f5ad69] text-[#101820] font-semibold text-xs sm:text-sm shrink-0"
          >
            Search Object
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
          <span className="text-[#AAB6BF] mr-1">Quick targets:</span>
          {QUICK_CUSTOM_QUERIES.map((q) => (
            <button
              key={q}
              type="button"
              onClick={() => {
                setCustomQueryInput(q);
                setActiveCustomQueries([q]);
                setActiveMode('custom');
              }}
              className="px-2 py-0.5 rounded-md bg-[#101820] border border-white/10 text-[#A5B4FC] hover:border-[#F29A4A]/50 capitalize"
            >
              {q}
            </button>
          ))}
        </div>

        {unsupportedNotice.length > 0 && detectionSource === 'coco' && (
          <p className="text-[11px] text-amber-300/90 bg-amber-950/30 border border-amber-500/30 rounded-lg px-3 py-1.5">
            Running in COCO 80 fallback runtime: items outside COCO (e.g. {unsupportedNotice.slice(0, 5).join(', ')}) require Open-Vocabulary YOLO-World weights + PyTorch runtime.
          </p>
        )}
        {memoryToast && (
          <p className="text-xs text-emerald-300 bg-emerald-950/40 border border-emerald-500/30 rounded-lg px-3 py-1.5">
            {memoryToast}
          </p>
        )}
      </div>

      {/* Statistics Bar */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
        <StatTile icon={Box} label="Objects" value={String(detections.length)} accent="orange" />
        <StatTile icon={Hash} label="Track IDs" value={String(uniqueTrackCount)} />
        <StatTile
          icon={Gauge}
          label="FPS"
          value={cameraOn && processingFps > 0 ? `${processingFps.toFixed(1)}` : '—'}
          sub={inferenceMs != null ? `${inferenceMs} ms` : undefined}
        />
        <StatTile
          icon={Activity}
          label="Confidence"
          value={avgConfidence != null ? `${avgConfidence}%` : '—'}
        />
        <StatTile
          icon={Camera}
          label="Camera"
          value={uiState}
          accent={
            uiState === 'Detection Error'
              ? 'rose'
              : uiState === 'Detection Running' || uiState === 'Processing Frame'
                ? 'emerald'
                : 'neutral'
          }
        />
        <StatTile
          icon={Eye}
          label="Model"
          value={
            modelStatus.status === 'ready'
              ? `${modelStatus.model ?? 'YOLO'} · ${modelStatus.device}`
              : modelStatus.status === 'offline'
                ? 'Offline'
                : modelStatus.status
          }
          sub={modelStatus.tracker}
          accent={modelStatus.status === 'ready' ? 'emerald' : 'rose'}
        />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_360px] gap-4 items-start">
        {/* Left: Edge-to-edge Mobile / Landscape Camera Preview */}
        <section className="space-y-3 min-w-0">
          <div className="relative rounded-2xl overflow-hidden border border-white/[0.08] bg-[#101820] aspect-[3/4] sm:aspect-video landscape:aspect-video min-h-[300px] shadow-2xl">
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              className={`absolute inset-0 w-full h-full object-contain transition-opacity ${
                cameraOn ? 'opacity-100' : 'opacity-0 pointer-events-none'
              }`}
            />
            <canvas
              ref={overlayCanvasRef}
              className="absolute inset-0 w-full h-full pointer-events-none"
            />

            <div className="absolute top-3 left-3 flex flex-wrap items-center gap-1.5">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-black/80 border border-white/15 text-[11px] font-mono uppercase text-white">
                <span
                  className={`w-2 h-2 rounded-full ${
                    cameraOn ? (paused ? 'bg-amber-400' : 'bg-red-500 animate-pulse') : 'bg-slate-500'
                  }`}
                />
                {cameraOn ? (paused ? 'PAUSED' : 'LIVE') : 'STANDBY'}
              </span>
              <span className="px-2 py-1 rounded-md bg-black/75 border border-white/10 text-[11px] font-mono text-[#F29A4A]">
                {uiState}
              </span>
            </div>

            {!cameraOn && (
              <div className="absolute inset-0 flex flex-col items-center justify-center text-center px-5 bg-[#101820]/90">
                <div className="w-14 h-14 rounded-2xl bg-[#18232D] border border-white/10 flex items-center justify-center mb-3">
                  <CameraOff className="w-7 h-7 text-[#F29A4A]" />
                </div>
                <h4 className="text-base sm:text-lg font-semibold text-[#F4F5F6]">
                  {uiState === 'Waiting for Camera' ? 'Requesting camera permission...' : 'Live Monitor Ready'}
                </h4>
                <p className="text-xs sm:text-sm text-[#AAB6BF] max-w-md mt-1 leading-relaxed">
                  {errorMsg || 'Tap Start Camera to activate rear camera detection with YOLO + ByteTrack.'}
                </p>
                <div className="mt-4 flex flex-wrap justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => void startMonitoring()}
                    className="min-h-[46px] inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-[#F29A4A] hover:bg-[#f5ad69] text-[#101820] font-semibold text-sm"
                  >
                    <Camera className="w-4 h-4" /> Start Camera
                  </button>
                  <label className="min-h-[46px] inline-flex items-center gap-2 px-4 py-3 rounded-xl bg-[#18232D] border border-white/15 text-xs sm:text-sm cursor-pointer">
                    <Upload className="w-4 h-4 text-[#A5B4FC]" /> Upload / Capture Photo
                    <input type="file" accept="image/*" capture="environment" onChange={handlePhotoFallback} className="hidden" />
                  </label>
                </div>
              </div>
            )}

            {cameraOn && errorMsg && (
              <div className="absolute bottom-3 left-3 right-3 rounded-xl border border-rose-500/50 bg-rose-950/90 px-3 py-2 text-xs text-rose-100 flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
                <span>{errorMsg}</span>
              </div>
            )}
          </div>

          {/* Mobile Detected Objects Trigger Bar (opens Mobile Bottom Sheet) */}
          <div className="lg:hidden">
            <button
              type="button"
              onClick={() => setMobileSheetOpen((v) => !v)}
              className="w-full min-h-[48px] rounded-2xl border border-[#F29A4A]/40 bg-[#18232D] px-4 py-3 flex items-center justify-between text-sm font-semibold text-[#F4F5F6]"
            >
              <span className="flex items-center gap-2">
                <Box className="w-4 h-4 text-[#F29A4A]" />
                Detected Objects ({filteredDetections.length})
              </span>
              <span className="flex items-center gap-1.5 text-xs text-[#F29A4A]">
                {mobileSheetOpen ? 'Hide Sheet' : 'Open Sheet'}
                {mobileSheetOpen ? <ChevronDown className="w-4 h-4" /> : <ChevronUp className="w-4 h-4" />}
              </span>
            </button>

            {mobileSheetOpen && (
              <div className="mt-2 rounded-2xl border border-white/10 bg-[#18232D] p-3.5 space-y-2.5 max-h-72 overflow-y-auto">
                {filteredDetections.length === 0 ? (
                  <p className="text-xs text-[#AAB6BF] text-center py-3">
                    {recognitionNote ?? 'No objects detected yet.'}
                  </p>
                ) : (
                  filteredDetections.map((obj) => (
                    <div
                      key={obj.track_id}
                      className="rounded-xl bg-[#101820] border border-white/[0.08] px-3.5 py-2.5 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-[#F4F5F6] uppercase truncate">
                          {obj.class_name} — ID {String(obj.track_id).padStart(2, '0')}
                        </p>
                        <p className="text-xs text-[#AAB6BF]">
                          {obj.category ? `${obj.category} · ` : ''}
                          {obj.position} · {obj.movement}
                        </p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="text-xs font-mono font-bold text-emerald-400">
                          {Math.round(obj.confidence * 100)}%
                        </span>
                        <button
                          type="button"
                          onClick={() => void handleRememberObject(obj)}
                          aria-label={`Save ${obj.class_name} to Find My Things`}
                          className="p-2 rounded-lg bg-[#18232D] border border-white/10 text-[#F29A4A]"
                        >
                          {savedTrackId === obj.track_id ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <BookmarkPlus className="w-3.5 h-3.5" />}
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            )}
          </div>

          {/* Controls */}
          <div className="rounded-2xl border border-white/[0.08] bg-[#18232D] p-3.5 space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              {!cameraOn ? (
                <button
                  type="button"
                  onClick={() => void startMonitoring()}
                  className="min-h-[44px] inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#F29A4A] text-[#101820] font-semibold text-xs sm:text-sm"
                >
                  <Camera className="w-4 h-4" /> Start Camera
                </button>
              ) : (
                <button
                  type="button"
                  onClick={stopMonitoring}
                  className="min-h-[44px] inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-rose-600 text-white font-semibold text-xs sm:text-sm"
                >
                  <Square className="w-4 h-4" /> Stop Camera
                </button>
              )}

              <button
                type="button"
                disabled={!cameraOn}
                onClick={handleTogglePause}
                className="min-h-[44px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#101820] border border-white/10 disabled:opacity-40 text-xs sm:text-sm"
              >
                {paused ? <Play className="w-4 h-4 text-emerald-400" /> : <Pause className="w-4 h-4 text-[#F29A4A]" />}
                {paused ? 'Resume' : 'Pause'}
              </button>

              <button
                type="button"
                disabled={!cameraOn}
                onClick={handleCaptureSnapshot}
                className="min-h-[44px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#101820] border border-white/10 disabled:opacity-40 text-xs sm:text-sm"
              >
                <Download className="w-4 h-4 text-[#F29A4A]" /> Snapshot
              </button>

              <button
                type="button"
                onClick={handleSwitchCamera}
                className="min-h-[44px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#101820] border border-white/10 text-xs sm:text-sm"
              >
                <SwitchCamera className="w-4 h-4" /> {facingMode === 'environment' ? 'Rear' : 'Front'}
              </button>

              {torchSupported && (
                <button
                  type="button"
                  onClick={() => void toggleTorch()}
                  className={`min-h-[44px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border text-xs sm:text-sm ${
                    torchOn ? 'border-[#F29A4A] bg-[#F29A4A]/20 text-[#F29A4A]' : 'border-white/10 bg-[#101820] text-[#AAB6BF]'
                  }`}
                >
                  <Flashlight className="w-4 h-4" /> {torchOn ? 'Light On' : 'Flashlight'}
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-white/[0.07]">
              <ToggleChip active={showBoxes} onClick={() => setShowBoxes((v) => !v)} icon={Box} label="Boxes" />
              <ToggleChip active={showLabels} onClick={() => setShowLabels((v) => !v)} icon={Tag} label="Labels" />
              <ToggleChip active={showTrackIds} onClick={() => setShowTrackIds((v) => !v)} icon={Hash} label="Track IDs" />
              <ToggleChip active={showTrails} onClick={() => setShowTrails((v) => !v)} icon={Route} label="Trails" />
              <ToggleChip
                active={!voiceMuted && voiceMode !== 'disabled'}
                onClick={() => setVoiceMuted((v) => !v)}
                icon={voiceMuted ? VolumeX : Volume2}
                label={voiceMuted ? 'Voice Off' : 'Voice On'}
              />
            </div>

            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 pt-2 border-t border-white/[0.07] text-xs">
              <label className="space-y-1">
                <span className="text-[#AAB6BF] flex items-center justify-between">
                  <span className="flex items-center gap-1"><Sliders className="w-3 h-3" /> Confidence</span>
                  <span className="font-mono text-[#F29A4A]">{Math.round(confThresh * 100)}%</span>
                </span>
                <input
                  type="range"
                  min={0.25}
                  max={0.85}
                  step={0.05}
                  value={confThresh}
                  onChange={(e) => setConfThresh(parseFloat(e.target.value))}
                  className="w-full accent-[#F29A4A]"
                />
              </label>

              <label className="space-y-1">
                <span className="text-[#AAB6BF] block">Resolution</span>
                <select
                  value={imgSize}
                  onChange={(e) => setImgSize(Number(e.target.value))}
                  className="w-full px-2.5 py-1.5 rounded-lg bg-[#101820] border border-white/10 text-[#F4F5F6]"
                >
                  <option value={320}>320px (Mobile Fast)</option>
                  <option value={480}>480px (Balanced)</option>
                  <option value={640}>640px (High Detail)</option>
                </select>
              </label>

              <label className="space-y-1">
                <span className="text-[#AAB6BF] block">Sampling Rate</span>
                <select
                  value={targetFps}
                  onChange={(e) => setTargetFps(Number(e.target.value))}
                  className="w-full px-2.5 py-1.5 rounded-lg bg-[#101820] border border-white/10 text-[#F4F5F6]"
                >
                  <option value={3}>3 FPS (Battery)</option>
                  <option value={5}>5 FPS (Mobile)</option>
                  <option value={6}>6 FPS (Balanced)</option>
                  <option value={10}>10 FPS (Fast)</option>
                </select>
              </label>

              <label className="space-y-1">
                <span className="text-[#AAB6BF] block">Voice &amp; Cooldown</span>
                <div className="flex gap-1.5">
                  <select
                    value={voiceMode}
                    onChange={(e) => setVoiceMode(e.target.value as VoiceAnnouncementMode)}
                    className="flex-1 min-w-0 px-2 py-1.5 rounded-lg bg-[#101820] border border-white/10 text-[#F4F5F6]"
                  >
                    <option value="all">All</option>
                    <option value="important">Important</option>
                    <option value="new">New only</option>
                    <option value="disabled">Muted</option>
                  </select>
                  <select
                    value={cooldownSec}
                    onChange={(e) => setCooldownSec(Number(e.target.value))}
                    className="w-14 px-1 py-1.5 rounded-lg bg-[#101820] border border-white/10 text-[#F4F5F6] font-mono"
                  >
                    <option value={2}>2s</option>
                    <option value={4}>4s</option>
                    <option value={6}>6s</option>
                  </select>
                </div>
              </label>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/[0.07] text-xs">
              <p className="text-[#AAB6BF] truncate max-w-full sm:max-w-md">
                Last spoken: <span className="text-[#F4F5F6]">{lastAnnouncement || 'None yet'}</span>
              </p>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleRepeatAnnouncement}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#101820] border border-white/10 text-[#F4F5F6]"
                >
                  <Repeat className="w-3.5 h-3.5" /> Repeat
                </button>
                <button
                  type="button"
                  onClick={stopSpeech}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#101820] border border-white/10 text-[#F4F5F6]"
                >
                  <VolumeX className="w-3.5 h-3.5" /> Stop
                </button>
              </div>
            </div>
          </div>
        </section>

        {/* Desktop Side Panel + Activity Timeline */}
        <aside className="space-y-4 min-w-0">
          <div className="hidden lg:block">
            <LiveDetectedObjectsPanel
              items={filteredDetections}
              counts={counts}
              categoryFilter={categoryFilter}
              availableCategories={availableCategories}
              onCategoryChange={setCategoryFilter}
              recognitionNote={recognitionNote}
              savedTrackId={savedTrackId}
              onRememberObject={(obj) => void handleRememberObject(obj)}
            />
          </div>

          <div className="rounded-2xl border border-white/[0.08] bg-[#18232D] p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-bold uppercase tracking-[0.16em] text-[#F29A4A]">
                LIVE ACTIVITY
              </h4>
              <button
                type="button"
                onClick={() => setActivityLog([])}
                className="inline-flex items-center gap-1 text-[11px] text-[#AAB6BF] hover:text-rose-300"
              >
                <Trash2 className="w-3 h-3" /> Clear
              </button>
            </div>

            {activityLog.length === 0 ? (
              <p className="text-xs text-[#AAB6BF] py-3">
                Session tracking events appear here automatically.
              </p>
            ) : (
              <ul className="space-y-1.5 max-h-56 overflow-y-auto pr-1">
                {activityLog.map((ev) => (
                  <li
                    key={ev.id}
                    className="rounded-lg bg-[#101820] border border-white/[0.06] px-3 py-2 text-xs flex items-start gap-2"
                  >
                    <span className="font-mono text-[11px] text-[#F29A4A] shrink-0">{ev.time}</span>
                    <span className="text-[#F4F5F6] leading-snug">{ev.text}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}

const LiveDetectedObjectsPanel = memo(function LiveDetectedObjectsPanel({
  items,
  counts,
  categoryFilter,
  availableCategories,
  onCategoryChange,
  recognitionNote,
  savedTrackId,
  onRememberObject,
}: {
  items: LiveTrackedObject[];
  counts: Record<string, number>;
  categoryFilter: string;
  availableCategories: string[];
  onCategoryChange: (cat: string) => void;
  recognitionNote: string | null;
  savedTrackId: number | null;
  onRememberObject: (obj: LiveTrackedObject) => void;
}) {
  return (
    <div className="rounded-2xl border border-white/[0.08] bg-[#18232D] p-4 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h4 className="text-xs font-bold uppercase tracking-[0.16em] text-[#F29A4A]">
          LIVE DETECTED OBJECTS
        </h4>
        <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-[#101820] border border-white/10 text-[#F4F5F6]">
          {items.length} active
        </span>
      </div>

      <div className="flex items-center gap-2">
        <Filter className="w-3.5 h-3.5 text-[#AAB6BF] shrink-0" />
        <select
          value={categoryFilter}
          onChange={(e) => onCategoryChange(e.target.value)}
          aria-label="Filter detected objects by category"
          className="flex-1 px-2.5 py-1.5 rounded-lg bg-[#101820] border border-white/10 text-xs text-[#F4F5F6] capitalize"
        >
          {availableCategories.map((c) => (
            <option key={c} value={c}>
              {c === 'all'
                ? 'All categories & objects'
                : c.startsWith('cat:')
                  ? `Category: ${c.slice(4).replace('_', ' ')}`
                  : `${c} (${counts[c] ?? 0})`}
            </option>
          ))}
        </select>
      </div>

      {items.length === 0 ? (
        <p className="text-xs text-[#AAB6BF] py-4 text-center">
          {recognitionNote ?? 'No active tracked objects in frame.'}
        </p>
      ) : (
        <ul className="space-y-2 max-h-80 overflow-y-auto pr-1">
          {items.map((obj) => (
            <li key={obj.track_id} className="rounded-xl border border-white/[0.08] bg-[#101820] p-3 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="font-bold text-sm text-[#F4F5F6] uppercase tracking-wide truncate">
                    {obj.class_name}
                  </span>
                  <span className="text-[11px] font-mono px-1.5 py-0.5 rounded bg-[#F29A4A]/15 border border-[#F29A4A]/30 text-[#F29A4A]">
                    ID: {String(obj.track_id).padStart(2, '0')}
                  </span>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <span className="text-xs font-mono text-[#AAB6BF]">×{counts[obj.class_name] ?? 1}</span>
                  <button
                    type="button"
                    onClick={() => onRememberObject(obj)}
                    title="Save to Find My Things"
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-[#18232D] border border-white/10 hover:border-[#F29A4A]/50 text-[10px] font-semibold text-[#F29A4A]"
                  >
                    {savedTrackId === obj.track_id ? (
                      <>
                        <Check className="w-3 h-3 text-emerald-400" /> Saved
                      </>
                    ) : (
                      <>
                        <BookmarkPlus className="w-3 h-3" /> Save
                      </>
                    )}
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs text-[#AAB6BF]">
                <span>
                  Conf: <strong className="font-mono text-emerald-400">{Math.round(obj.confidence * 100)}%</strong>
                </span>
                <span>
                  Pos: <strong className="text-[#F4F5F6]">{obj.position}</strong>
                </span>
                <span>
                  Category: <strong className="text-[#F4F5F6] capitalize">{(obj.category ?? 'general').replace('_', ' ')}</strong>
                </span>
                <span>
                  Motion: <strong className="text-[#A5B4FC]">{obj.movement}</strong>
                </span>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
});

function StatTile({
  icon: Icon,
  label,
  value,
  sub,
  accent = 'neutral',
}: {
  icon: typeof Box;
  label: string;
  value: string;
  sub?: string;
  accent?: 'neutral' | 'orange' | 'emerald' | 'rose';
}) {
  const accentClass =
    accent === 'orange'
      ? 'text-[#F29A4A]'
      : accent === 'emerald'
        ? 'text-emerald-400'
        : accent === 'rose'
          ? 'text-rose-400'
          : 'text-[#F4F5F6]';

  return (
    <div className="rounded-xl border border-white/[0.08] bg-[#18232D] px-3 py-2.5">
      <div className="flex items-center justify-between gap-1 text-[10px] uppercase tracking-wider text-[#AAB6BF]">
        <span className="truncate">{label}</span>
        <Icon className={`w-3.5 h-3.5 shrink-0 ${accentClass}`} />
      </div>
      <p className={`text-sm font-bold font-mono mt-1 truncate ${accentClass}`}>{value}</p>
      {sub && <p className="text-[10px] font-mono text-[#AAB6BF] truncate">{sub}</p>}
    </div>
  );
}

function ToggleChip({
  active,
  onClick,
  icon: Icon,
  label,
}: {
  active: boolean;
  onClick: () => void;
  icon: typeof Box;
  label: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`min-h-[36px] inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-medium transition-colors ${
        active
          ? 'border-[#F29A4A]/50 bg-[#F29A4A]/15 text-[#F29A4A]'
          : 'border-white/10 bg-[#101820] text-[#AAB6BF] hover:text-[#F4F5F6]'
      }`}
    >
      <Icon className="w-3.5 h-3.5" />
      {label}
    </button>
  );
}
