import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bookmark,
  BookmarkPlus,
  Camera,
  CameraOff,
  Clock,
  Crosshair,
  Flashlight,
  History,
  Mic,
  MicOff,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Square,
  SwitchCamera,
  Trash2,
  Upload,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type {
  BackendModelStatus,
  FindCommandParsed,
  FindHistoryEntry,
  FindSearchMethod,
  FindSearchState,
  LiveDetectionMessage,
  LiveTrackedObject,
  ObjectMemoryItem,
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
import { parseFindCommandLocal } from '../lib/commandParser';
import { capitalize, pluralize } from '../lib/context';
import {
  isSpeechRecognitionSupported,
  listenOnce,
  speak,
  stopSpeech,
  unlockSpeech,
} from '../lib/speech';

const COMMON_SEARCH_OBJECTS = [
  'Phone',
  'Laptop',
  'Water Bottle',
  'Keys',
  'Wallet',
  'Glasses',
  'Backpack',
  'Book',
  'Notebook',
  'Pen',
  'Chair',
  'Table',
  'Cup',
  'Shoes',
  'Remote',
  'Headphones',
  'Watch',
];

const EXAMPLE_COMMANDS = [
  'Navi, find my phone',
  'Find my water bottle',
  'Where is my laptop?',
  'Look for my keys',
  'Locate my wallet',
  'Search for my glasses',
  'Where did I last see my wallet?',
];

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
  return {
    offsetX: (containerW - drawW) / 2,
    offsetY: (containerH - drawH) / 2,
    drawW,
    drawH,
  };
}

function formatClock(date = new Date()): string {
  return date.toLocaleTimeString([], { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

export default function FindAnythingView({
  initialCommand,
  initialMethod,
  onClearInitial,
  onCameraActivated,
  onNavigateToMemory,
}: {
  initialCommand?: string | null;
  initialMethod?: FindSearchMethod | null;
  onClearInitial?: () => void;
  onCameraActivated?: () => void;
  onNavigateToMemory?: (query?: string) => void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const overlayCanvasRef = useRef<HTMLCanvasElement>(null);
  const captureCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const frameTimerRef = useRef<number | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const reconnectAttemptRef = useRef(0);
  const inFlightRef = useRef(false);
  const streamRef = useRef<MediaStream | null>(null);
  const cameraOnRef = useRef(false);
  const stopListeningRef = useRef<(() => void) | null>(null);

  const isNarrowMobile = typeof window !== 'undefined' && window.innerWidth < 640;

  const [commandInput, setCommandInput] = useState('');
  const [searchMethod, setSearchMethod] = useState<FindSearchMethod>('live');
  const [searchState, setSearchState] = useState<FindSearchState>('Waiting for Command');
  const [parsedTarget, setParsedTarget] = useState<FindCommandParsed | null>(null);

  const [cameraOn, setCameraOn] = useState(false);
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [capabilityWarning, setCapabilityWarning] = useState<string | null>(null);

  const [voiceEnabled, setVoiceEnabled] = useState(true);
  const [lastSpokenText, setLastSpokenText] = useState('');
  const [confThresh, setConfThresh] = useState(0.26);
  const [imgSize] = useState(() => (isNarrowMobile ? 320 : 480));
  const [targetFps] = useState(() => (isNarrowMobile ? 4 : 6));

  const [matches, setMatches] = useState<LiveTrackedObject[]>([]);
  const [inferenceMs, setInferenceMs] = useState<number | null>(null);
  const [detectionSource, setDetectionSource] = useState<'open_vocabulary' | 'coco'>('coco');
  const [memoryMatches, setMemoryMatches] = useState<ObjectMemoryItem[]>([]);
  const [memoryAnswer, setMemoryAnswer] = useState<string | null>(null);
  const [memoryBusy, setMemoryBusy] = useState(false);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  const [history, setHistory] = useState<FindHistoryEntry[]>(() => {
    try {
      const saved = sessionStorage.getItem('navivision_find_history');
      return saved ? (JSON.parse(saved) as FindHistoryEntry[]) : [];
    } catch {
      return [];
    }
  });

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

  const activeConfigRef = useRef({
    queries: [] as string[],
    targetLabel: '',
    confThresh,
    imgSize,
    voiceEnabled,
    method: 'live' as FindSearchMethod,
  });
  activeConfigRef.current = {
    queries: parsedTarget?.searchQueries ?? [],
    targetLabel: parsedTarget?.displayName || parsedTarget?.targetObject || '',
    confThresh,
    imgSize,
    voiceEnabled,
    method: searchMethod,
  };

  const emptyFrameStreakRef = useRef(0);
  const lastSpokeAtRef = useRef(0);
  const lastAnnouncementKeyRef = useRef('');
  const currentHistoryIdRef = useRef<string | null>(null);

  const persistHistory = useCallback((next: FindHistoryEntry[]) => {
    setHistory(next);
    try {
      sessionStorage.setItem('navivision_find_history', JSON.stringify(next));
    } catch {
      // ignore storage quota errors
    }
  }, []);

  const addHistoryEntry = useCallback(
    (entry: Omit<FindHistoryEntry, 'id' | 'timestamp'>): string => {
      const id =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      const item: FindHistoryEntry = {
        ...entry,
        id,
        timestamp: formatClock(),
      };
      setHistory((prev) => {
        const next = [item, ...prev.slice(0, 29)];
        try {
          sessionStorage.setItem('navivision_find_history', JSON.stringify(next));
        } catch {
          // ignore
        }
        return next;
      });
      return id;
    },
    []
  );

  const updateHistoryStatus = useCallback((id: string | null, status: string, matchCount: number) => {
    if (!id) return;
    setHistory((prev) => {
      const next = prev.map((h) => (h.id === id ? { ...h, status, matchCount } : h));
      try {
        sessionStorage.setItem('navivision_find_history', JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  const fetchModelStatus = useCallback(async () => {
    try {
      const res = await apiFetch('/api/models/status');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as BackendModelStatus;
      setModelStatus(data);
    } catch {
      setModelStatus((prev) => ({ ...prev, status: 'offline', loaded: false }));
    }
  }, []);

  useEffect(() => {
    void fetchModelStatus();
  }, [fetchModelStatus]);

  const speakFeedback = useCallback(
    (text: string, dedupKey?: string, force = false) => {
      const clean = text.trim();
      if (!clean) return;
      if (!activeConfigRef.current.voiceEnabled) return;
      const now = Date.now();
      if (!force) {
        if (dedupKey && dedupKey === lastAnnouncementKeyRef.current && now - lastSpokeAtRef.current < 12000) {
          return;
        }
        if (now - lastSpokeAtRef.current < 3500) return;
      }
      lastSpokeAtRef.current = now;
      if (dedupKey) lastAnnouncementKeyRef.current = dedupKey;
      setLastSpokenText(clean);
      speak(clean);
    },
    []
  );

  const drawHighlightOverlay = useCallback(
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
      if (!cameraOn || items.length === 0) return;

      const vw = video.videoWidth || 640;
      const vh = video.videoHeight || 480;
      const { offsetX, offsetY, drawW, drawH } = computeVideoRenderRect(cw, ch, vw, vh);

      for (const obj of items) {
        const [nx, ny, nw, nh] = obj.bbox_norm;
        const x = offsetX + nx * drawW;
        const y = offsetY + ny * drawH;
        const w = nw * drawW;
        const h = nh * drawH;

        // Glowing target highlight halo + warm orange reticle corners
        ctx.fillStyle = 'rgba(242, 154, 74, 0.14)';
        ctx.fillRect(x, y, w, h);

        ctx.strokeStyle = '#F29A4A';
        ctx.lineWidth = 2.5;
        ctx.strokeRect(x, y, w, h);

        const corner = Math.min(18, Math.max(8, Math.min(w, h) * 0.22));
        ctx.lineWidth = 4;
        ctx.strokeStyle = '#FFD099';
        ctx.beginPath();
        ctx.moveTo(x, y + corner);
        ctx.lineTo(x, y);
        ctx.lineTo(x + corner, y);
        ctx.moveTo(x + w - corner, y);
        ctx.lineTo(x + w, y);
        ctx.lineTo(x + w, y + corner);
        ctx.moveTo(x, y + h - corner);
        ctx.lineTo(x, y + h);
        ctx.lineTo(x + corner, y + h);
        ctx.moveTo(x + w - corner, y + h);
        ctx.lineTo(x + w, y + h);
        ctx.lineTo(x + w, y + h - corner);
        ctx.stroke();

        const caption = `${obj.class_name.toUpperCase()} #${String(obj.track_id).padStart(2, '0')} · ${Math.round(
          obj.confidence * 100
        )}% · ${obj.position}`;
        ctx.font = '600 12px ui-monospace, SFMono-Regular, Menlo, monospace';
        const padX = 8;
        const textW = ctx.measureText(caption).width;
        const pillW = Math.min(drawW, textW + padX * 2);
        const pillH = 24;
        const pillX = Math.max(offsetX, Math.min(offsetX + drawW - pillW, x));
        const pillY = y - pillH - 4 >= offsetY ? y - pillH - 4 : y + 4;

        ctx.fillStyle = 'rgba(242, 154, 74, 0.96)';
        ctx.fillRect(pillX, pillY, pillW, pillH);
        ctx.fillStyle = '#101820';
        ctx.fillText(caption, pillX + padX, pillY + 16, pillW - padX * 2);
      }
    },
    [cameraOn]
  );

  const matchesRef = useRef<LiveTrackedObject[]>(matches);
  matchesRef.current = matches;

  useEffect(() => {
    drawHighlightOverlay(matches);
  }, [matches, drawHighlightOverlay]);

  useEffect(() => {
    const canvas = overlayCanvasRef.current;
    if (!canvas) return;
    const ro = new ResizeObserver(() => {
      drawHighlightOverlay(matchesRef.current);
    });
    ro.observe(canvas);
    return () => ro.disconnect();
  }, [drawHighlightOverlay]);

  const closeSocket = useCallback(() => {
    if (frameTimerRef.current !== null) {
      window.clearInterval(frameTimerRef.current);
      frameTimerRef.current = null;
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

  const stopLiveCameraAndSearch = useCallback(
    (nextState: FindSearchState = 'Search Cancelled') => {
      cameraOnRef.current = false;
      closeSocket();
      stopCameraStream(streamRef.current, videoRef.current);
      streamRef.current = null;
      setCameraOn(false);
      setTorchSupported(false);
      setTorchOn(false);
      setMatches([]);
      setInferenceMs(null);
      setSearchState(nextState);
      emptyFrameStreakRef.current = 0;

      const canvas = overlayCanvasRef.current;
      if (canvas) {
        canvas.getContext('2d')?.clearRect(0, 0, canvas.width, canvas.height);
      }
      if (nextState === 'Search Cancelled') {
        updateHistoryStatus(currentHistoryIdRef.current, 'Cancelled', 0);
        stopSpeech();
      }
    },
    [closeSocket, updateHistoryStatus]
  );

  useEffect(() => {
    const videoEl = videoRef.current;
    const detach = attachCameraBackgroundRelease(() => stopLiveCameraAndSearch('Search Cancelled'));
    return () => {
      detach();
      stopListeningRef.current?.();
      cameraOnRef.current = false;
      if (frameTimerRef.current !== null) window.clearInterval(frameTimerRef.current);
      if (reconnectTimerRef.current !== null) window.clearTimeout(reconnectTimerRef.current);
      wsRef.current?.close();
      stopCameraStream(streamRef.current, videoEl);
      streamRef.current = null;
      stopSpeech();
    };
  }, [stopLiveCameraAndSearch]);

  const handleDetectionResults = useCallback(
    (items: LiveTrackedObject[], src?: 'open_vocabulary' | 'coco') => {
      if (src) setDetectionSource(src);
      const cfg = activeConfigRef.current;
      if (cfg.queries.length === 0) return;

      const accepted = items.filter((d) => d.confidence >= cfg.confThresh);
      const borderline = items.filter((d) => d.confidence < cfg.confThresh);
      setMatches(accepted);

      const label = cfg.targetLabel || cfg.queries[0];
      if (accepted.length === 1) {
        emptyFrameStreakRef.current = 0;
        setSearchState('Object Found');
        updateHistoryStatus(currentHistoryIdRef.current, 'Object Found', 1);
        const top = accepted[0];
        const pos = top.position.toLowerCase();
        const posPhrase = pos === 'center' ? 'near the center' : `near the ${pos}`;
        speakFeedback(`Your ${label} is detected ${posPhrase}.`, `found1:${top.track_id}:${top.position}`);
      } else if (accepted.length > 1) {
        emptyFrameStreakRef.current = 0;
        setSearchState('Multiple Objects Found');
        updateHistoryStatus(currentHistoryIdRef.current, 'Multiple Objects Found', accepted.length);
        speakFeedback(
          `${accepted.length} ${pluralize(label)} detected in view.`,
          `foundN:${label}:${accepted.length}`
        );
      } else {
        emptyFrameStreakRef.current += 1;
        if (borderline.length > 0 && emptyFrameStreakRef.current >= 3) {
          setSearchState('Object Not Found');
          updateHistoryStatus(currentHistoryIdRef.current, 'Low confidence', 0);
          speakFeedback('I cannot confidently identify your requested object.', `lowconf:${label}`);
        } else if (emptyFrameStreakRef.current >= 4) {
          setSearchState('Object Not Found');
          updateHistoryStatus(currentHistoryIdRef.current, 'Object Not Found', 0);
          speakFeedback('I cannot see that object in the current view. Try moving the camera.', `notfound:${label}`);
        } else {
          setSearchState('Searching');
        }
      }
    },
    [speakFeedback, updateHistoryStatus]
  );

  const connectWebSocket = useCallback(() => {
    closeSocket();
    const ws = new WebSocket(getWsUrl('/ws/live-detection'));
    wsRef.current = ws;

    ws.onopen = () => {
      reconnectAttemptRef.current = 0;
      setErrorMsg(null);
      const cfg = activeConfigRef.current;
      ws.send(
        JSON.stringify({
          type: 'config',
          conf: Math.min(0.2, cfg.confThresh),
          imgsz: cfg.imgSize,
          detect_mode: 'custom',
          custom_queries: cfg.queries,
          reset_tracker: true,
        })
      );
    };

    ws.onmessage = (event) => {
      inFlightRef.current = false;
      try {
        const msg = JSON.parse(event.data as string) as LiveDetectionMessage;
        if (msg.type === 'status') {
          if (msg.status === 'missing_weights' || msg.status === 'error') {
            setErrorMsg(msg.message ?? 'Object detection model weights are not available.');
          }
          return;
        }
        if (msg.type === 'error') {
          setErrorMsg(msg.message ?? 'Live search detection error.');
          return;
        }
        if (msg.type === 'detections') {
          if (typeof msg.inference_ms === 'number') setInferenceMs(msg.inference_ms);
          handleDetectionResults(msg.detections ?? [], msg.detection_source);
        }
      } catch {
        // ignore malformed frames
      }
    };

    ws.onerror = () => {
      inFlightRef.current = false;
      setErrorMsg('Search stream interrupted. Reconnecting...');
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
  }, [closeSocket, handleDetectionResults]);

  // Push updated target queries over existing open WebSocket without dropping camera
  useEffect(() => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN && parsedTarget?.searchQueries.length) {
      ws.send(
        JSON.stringify({
          type: 'config',
          conf: Math.min(0.2, confThresh),
          imgsz: imgSize,
          detect_mode: 'custom',
          custom_queries: parsedTarget.searchQueries,
          reset_tracker: true,
        })
      );
    }
  }, [confThresh, imgSize, parsedTarget]);

  // Continuous frame capture loop while live camera search is active
  useEffect(() => {
    if (!cameraOn || searchMethod !== 'live' || !parsedTarget?.searchQueries.length) {
      if (frameTimerRef.current !== null) {
        window.clearInterval(frameTimerRef.current);
        frameTimerRef.current = null;
      }
      return;
    }

    const intervalMs = Math.max(80, Math.round(1000 / targetFps));
    frameTimerRef.current = window.setInterval(() => {
      const ws = wsRef.current;
      const video = videoRef.current;
      if (!ws || ws.readyState !== WebSocket.OPEN || !video || video.readyState < 2) return;
      if (inFlightRef.current) return;

      inFlightRef.current = true;
      const maxCap = Math.min(720, Math.max(imgSize, 480));
      void captureVideoJpegBlob(video, getOffscreenCanvas(captureCanvasRef), maxCap, 0.72).then((blob) => {
        if (!blob || !wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) {
          inFlightRef.current = false;
          return;
        }
        wsRef.current.send(blob);
      });
    }, intervalMs);

    return () => {
      if (frameTimerRef.current !== null) {
        window.clearInterval(frameTimerRef.current);
        frameTimerRef.current = null;
      }
    };
  }, [cameraOn, imgSize, parsedTarget, searchMethod, targetFps]);

  const startCameraForSearch = async (overrideFacing?: 'environment' | 'user') => {
    unlockSpeech();
    onCameraActivated?.();
    setErrorMsg(null);
    const desiredFacing = overrideFacing ?? facingMode;

    try {
      stopCameraStream(streamRef.current, videoRef.current);
      const stream = await openCameraStream(desiredFacing, () => {
        setErrorMsg('Camera disconnected.');
        stopLiveCameraAndSearch('Search Cancelled');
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
      setSearchState('Searching');
      connectWebSocket();
    } catch (err) {
      cameraOnRef.current = false;
      setCameraOn(false);
      const msg = err instanceof Error ? err.message : 'Camera permission is required.';
      if (/permission|denied|notallowed|gesture/i.test(msg)) {
        setSearchState('Camera Permission Required');
      }
      setErrorMsg(msg);
      speakFeedback('Camera permission is required to search in live view.', 'camperm', true);
    }
  };

  const runMemorySearch = useCallback(
    async (parsed: FindCommandParsed, rawCmd: string) => {
      if (cameraOnRef.current) stopLiveCameraAndSearch('Searching');
      setMemoryBusy(true);
      setErrorMsg(null);
      setCapabilityWarning(null);
      setSearchState('Searching');
      const histId = addHistoryEntry({
        query: rawCmd,
        objectCategory: parsed.targetObject || rawCmd,
        method: 'memory',
        status: 'Searching',
        matchCount: 0,
      });
      currentHistoryIdRef.current = histId;

      try {
        const searchTerm = parsed.targetObject || rawCmd;
        const res = await apiFetch(`/api/memory/search?q=${encodeURIComponent(searchTerm)}`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = (await res.json()) as { answer: string; matches: ObjectMemoryItem[] };
        const foundList = data.matches ?? [];
        setMemoryMatches(foundList);
        setMemoryAnswer(data.answer);
        if (foundList.length > 0) {
          const nextSt: FindSearchState = foundList.length > 1 ? 'Multiple Objects Found' : 'Object Found';
          setSearchState(nextSt);
          updateHistoryStatus(histId, `Memory (${foundList.length})`, foundList.length);
        } else {
          setSearchState('Object Not Found');
          updateHistoryStatus(histId, 'No memory found', 0);
        }
        speakFeedback(data.answer, `mem:${searchTerm}`, true);
      } catch (err) {
        setSearchState('Object Not Found');
        setErrorMsg(err instanceof Error ? err.message : 'Could not search saved object memories.');
      } finally {
        setMemoryBusy(false);
      }
    },
    [addHistoryEntry, speakFeedback, stopLiveCameraAndSearch, updateHistoryStatus]
  );

  const executeFindCommand = useCallback(
    async (rawCommand: string, explicitMethod?: FindSearchMethod) => {
      const clean = rawCommand.trim();
      if (!clean) return;
      unlockSpeech();
      setCommandInput(clean);
      setErrorMsg(null);
      setCapabilityWarning(null);
      emptyFrameStreakRef.current = 0;
      lastAnnouncementKeyRef.current = '';

      const parsed = parseFindCommandLocal(clean, explicitMethod);
      setParsedTarget(parsed);
      setSearchMethod(parsed.method);

      if (!parsed.targetObject) {
        setErrorMsg('Please mention an object to search for (e.g. "Find my phone" or "Where is my laptop?").');
        setSearchState('Waiting for Command');
        return;
      }

      if (parsed.method === 'memory') {
        await runMemorySearch(parsed, clean);
        return;
      }

      // Check backend model support honestly
      const openVocabOk =
        modelStatus.open_vocab_status === 'ready' || modelStatus.open_vocab_status === 'available_lazy';
      if (modelStatus.status === 'ready' && !openVocabOk && !parsed.cocoSupported) {
        setCapabilityWarning(
          `"${parsed.displayName}" is outside the COCO 80 fallback model (YOLO-World weights unavailable on this host). Check Memory Search or use supported everyday categories.`
        );
      }

      const histId = addHistoryEntry({
        query: clean,
        objectCategory: parsed.targetObject,
        method: 'live',
        status: 'Searching',
        matchCount: 0,
      });
      currentHistoryIdRef.current = histId;

      setMatches([]);
      setSearchState('Searching');
      speakFeedback(`Searching for your ${parsed.displayName}.`, `start:${parsed.targetObject}`, true);

      if (!cameraOnRef.current) {
        await startCameraForSearch();
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [addHistoryEntry, modelStatus.open_vocab_status, modelStatus.status, runMemorySearch, speakFeedback]
  );

  useEffect(() => {
    if (initialCommand) {
      void executeFindCommand(initialCommand, initialMethod ?? undefined);
      onClearInitial?.();
    }
  }, [executeFindCommand, initialCommand, initialMethod, onClearInitial]);

  const handleVoiceSearchToggle = () => {
    unlockSpeech();
    if (searchState === 'Listening') {
      stopListeningRef.current?.();
      stopListeningRef.current = null;
      setSearchState(cameraOn ? 'Searching' : 'Waiting for Command');
      return;
    }
    if (!isSpeechRecognitionSupported()) {
      setErrorMsg('Voice input is not supported in this browser. Type your command below or tap an object chip.');
      return;
    }
    setErrorMsg(null);
    setSearchState('Listening');
    stopListeningRef.current = listenOnce(
      (transcript) => {
        setCommandInput(transcript);
        void executeFindCommand(transcript, searchMethod === 'memory' ? 'memory' : undefined);
      },
      (reason) => {
        setErrorMsg(reason);
        setSearchState(cameraOn ? 'Searching' : 'Waiting for Command');
      },
      () => {
        stopListeningRef.current = null;
        setSearchState((curr) => (curr === 'Listening' ? (cameraOnRef.current ? 'Searching' : 'Waiting for Command') : curr));
      }
    );
  };

  const handlePhotoFallback = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    unlockSpeech();
    setErrorMsg(null);

    const activeQuery =
      commandInput.trim() || parsedTarget?.rawCommand || 'Find objects';
    const parsed = parseFindCommandLocal(activeQuery, 'live');
    setParsedTarget(parsed);
    setSearchState('Searching');

    try {
      const form = new FormData();
      form.append('file', file);
      form.append('command', activeQuery);
      form.append('method', 'live');
      form.append('conf', String(confThresh));
      form.append('imgsz', String(imgSize));

      const res = await apiFetch('/api/find/search', { method: 'POST', body: form });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as {
        detections: LiveTrackedObject[];
        spoken: string;
        state: FindSearchState;
        inference_ms?: number;
        detection_source?: 'open_vocabulary' | 'coco';
      };
      setMatches(data.detections ?? []);
      if (typeof data.inference_ms === 'number') setInferenceMs(data.inference_ms);
      if (data.detection_source) setDetectionSource(data.detection_source);
      setSearchState(data.state);
      speakFeedback(data.spoken, `photo:${data.state}`, true);
      addHistoryEntry({
        query: activeQuery,
        objectCategory: parsed.targetObject || activeQuery,
        method: 'live',
        status: data.state,
        matchCount: data.detections?.length ?? 0,
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Photo search failed.');
      setSearchState('Waiting for Command');
    }
  };

  const handleRememberMatch = async (obj: LiveTrackedObject) => {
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

      const res = await apiFetch('/api/memory/save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          object: obj.class_name,
          position: obj.position,
          scene: `Located via Find Anything at ${obj.position}.`,
          user_label: 'find anything',
          snapshot_b64: snapshotB64,
          confidence: obj.confidence,
        }),
      });
      if (!res.ok) throw new Error('Could not save observation');
      setSavedNotice(`Saved "${obj.class_name}" (${obj.position}) to Find My Things.`);
      window.setTimeout(() => setSavedNotice(null), 3000);
    } catch {
      setErrorMsg('Failed to save location to Find My Things.');
    }
  };

  const handleSwitchCamera = () => {
    const next = facingMode === 'environment' ? 'user' : 'environment';
    setFacingMode(next);
    if (cameraOn) void startCameraForSearch(next);
  };

  const toggleTorch = async () => {
    const next = !torchOn;
    const ok = await setTorchEnabled(streamRef.current, next);
    if (ok) setTorchOn(next);
  };

  const stateBadgeClass = useMemo(() => {
    switch (searchState) {
      case 'Object Found':
      case 'Multiple Objects Found':
        return 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300';
      case 'Listening':
      case 'Searching':
        return 'border-[#F29A4A]/50 bg-[#F29A4A]/15 text-[#F29A4A]';
      case 'Object Not Found':
      case 'Camera Permission Required':
        return 'border-amber-400/40 bg-amber-500/15 text-amber-200';
      case 'Search Cancelled':
        return 'border-rose-500/40 bg-rose-500/15 text-rose-300';
      default:
        return 'border-white/15 bg-[#101820] text-[#AAB6BF]';
    }
  }, [searchState]);

  const speechRecSupported = isSpeechRecognitionSupported();

  return (
    <div className="space-y-4">
      {/* Header Card */}
      <div className="rounded-2xl border border-white/[0.08] bg-[#18232D] px-4 sm:px-5 py-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.18em] text-[#F29A4A]">
            <Crosshair className="w-3.5 h-3.5" />
            Voice-Controlled Object Search
          </div>
          <h3 className="text-lg sm:text-xl font-bold text-[#F4F5F6] mt-0.5">
            Find Anything
          </h3>
          <p className="text-xs sm:text-sm text-[#AAB6BF]">
            Just Ask. NaviVision Finds.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          {/* Separate Live Search vs Memory Search toggle */}
          <div className="inline-flex rounded-xl bg-[#101820] border border-white/10 p-1">
            <button
              type="button"
              onClick={() => {
                setSearchMethod('live');
                if (parsedTarget && commandInput.trim()) {
                  void executeFindCommand(commandInput, 'live');
                }
              }}
              className={`min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-medium transition-colors ${
                searchMethod === 'live' ? 'bg-[#F29A4A] text-[#101820]' : 'text-[#AAB6BF] hover:text-[#F4F5F6]'
              }`}
            >
              <Camera className="w-3.5 h-3.5" />
              Live Search
            </button>
            <button
              type="button"
              onClick={() => {
                setSearchMethod('memory');
                if (parsedTarget && commandInput.trim()) {
                  void executeFindCommand(commandInput, 'memory');
                } else {
                  stopLiveCameraAndSearch('Waiting for Command');
                }
              }}
              className={`min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-medium transition-colors ${
                searchMethod === 'memory' ? 'bg-[#A5B4FC] text-[#101820]' : 'text-[#AAB6BF] hover:text-[#F4F5F6]'
              }`}
            >
              <Bookmark className="w-3.5 h-3.5" />
              Memory Search
            </button>
          </div>

          <button
            type="button"
            onClick={() => {
              const next = !voiceEnabled;
              setVoiceEnabled(next);
              if (!next) stopSpeech();
            }}
            className="min-h-[40px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#101820] border border-white/10 text-[#F4F5F6]"
          >
            {voiceEnabled ? <Volume2 className="w-4 h-4 text-[#F29A4A]" /> : <VolumeX className="w-4 h-4 text-[#AAB6BF]" />}
            {voiceEnabled ? 'Voice On' : 'Muted'}
          </button>
        </div>
      </div>

      {/* Voice + Text Command Bar */}
      <div className="rounded-2xl border border-white/[0.08] bg-[#18232D] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className={`inline-flex items-center gap-2 px-3 py-1 rounded-full border text-xs font-semibold ${stateBadgeClass}`}>
            <span className="w-2 h-2 rounded-full bg-current" />
            {searchState}
          </span>
          {parsedTarget?.targetObject && (
            <span className="text-xs text-[#AAB6BF]">
              Target:{' '}
              <strong className="text-[#F29A4A] uppercase">{parsedTarget.displayName}</strong>{' '}
              <span className="text-[11px] font-mono">({parsedTarget.category})</span>
            </span>
          )}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void executeFindCommand(commandInput, searchMethod);
          }}
          className="flex flex-col sm:flex-row gap-2"
        >
          <div className="relative flex-1 flex items-center gap-2">
            <button
              type="button"
              onClick={handleVoiceSearchToggle}
              disabled={!speechRecSupported && searchState !== 'Listening'}
              title={speechRecSupported ? 'Speak object command' : 'Speech recognition unavailable in this browser'}
              className={`min-w-[48px] min-h-[48px] rounded-xl flex items-center justify-center border shrink-0 transition-colors ${
                searchState === 'Listening'
                  ? 'border-rose-400 bg-rose-500 text-white animate-pulse'
                  : 'border-[#F29A4A]/50 bg-[#F29A4A]/15 text-[#F29A4A] hover:bg-[#F29A4A]/25 disabled:opacity-40'
              }`}
              aria-label={searchState === 'Listening' ? 'Stop voice listening' : 'Start voice search'}
            >
              {searchState === 'Listening' ? <MicOff className="w-5 h-5" /> : <Mic className="w-5 h-5" />}
            </button>

            <div className="relative flex-1">
              <Search className="w-4 h-4 text-[#AAB6BF] absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={commandInput}
                onChange={(e) => setCommandInput(e.target.value)}
                placeholder='Ask: "Navi, find my phone" or "Where did I last see my wallet?"'
                aria-label="Object search command"
                className="w-full min-h-[48px] pl-10 pr-9 py-2.5 rounded-xl bg-[#101820] border border-white/10 focus:border-[#F29A4A]/60 outline-none text-sm text-[#F4F5F6]"
              />
              {commandInput && (
                <button
                  type="button"
                  onClick={() => setCommandInput('')}
                  aria-label="Clear command"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[#AAB6BF] hover:text-[#F4F5F6]"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
          </div>

          <div className="flex gap-2">
            <button
              type="submit"
              className="flex-1 sm:flex-initial min-h-[48px] px-5 py-2.5 rounded-xl bg-[#F29A4A] hover:bg-[#f5ad69] text-[#101820] font-semibold text-sm inline-flex items-center justify-center gap-2"
            >
              <Crosshair className="w-4 h-4" />
              Find
            </button>
            {(cameraOn || searchState === 'Searching' || searchState === 'Object Not Found') && (
              <button
                type="button"
                onClick={() => stopLiveCameraAndSearch('Search Cancelled')}
                className="min-h-[48px] px-4 py-2.5 rounded-xl bg-rose-600/90 hover:bg-rose-600 text-white font-semibold text-sm inline-flex items-center justify-center gap-1.5"
              >
                <Square className="w-4 h-4" />
                Cancel
              </button>
            )}
          </div>
        </form>

        {/* Supported Everyday Quick Object Buttons */}
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] uppercase tracking-wider text-[#AAB6BF] mr-1">Common items:</span>
            {COMMON_SEARCH_OBJECTS.map((item) => (
              <button
                key={item}
                type="button"
                onClick={() => void executeFindCommand(`Find my ${item.toLowerCase()}`, 'live')}
                className="min-h-[32px] px-2.5 py-1 rounded-lg bg-[#101820] border border-white/10 hover:border-[#F29A4A]/50 text-xs text-[#F4F5F6]"
              >
                {item}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] uppercase tracking-wider text-[#A5B4FC] mr-1">Try saying:</span>
            {EXAMPLE_COMMANDS.map((cmd) => (
              <button
                key={cmd}
                type="button"
                onClick={() => void executeFindCommand(cmd)}
                className="px-2.5 py-1 rounded-md bg-[#101820]/70 border border-white/[0.06] hover:border-[#A5B4FC]/40 text-[11px] text-[#AAB6BF] hover:text-[#F4F5F6]"
              >
                &ldquo;{cmd}&rdquo;
              </button>
            ))}
          </div>
        </div>

        {capabilityWarning && (
          <div className="rounded-xl border border-amber-500/40 bg-amber-950/30 px-3.5 py-2.5 text-xs text-amber-200 flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
            <span>{capabilityWarning}</span>
          </div>
        )}
        {errorMsg && (
          <div className="rounded-xl border border-rose-500/40 bg-rose-950/30 px-3.5 py-2.5 text-xs text-rose-200 flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
            <span>{errorMsg}</span>
          </div>
        )}
        {savedNotice && (
          <div className="rounded-xl border border-emerald-500/40 bg-emerald-950/40 px-3.5 py-2 text-xs text-emerald-200">
            {savedNotice}
          </div>
        )}
      </div>

      {/* Main Split: Live Search Viewport OR Memory Search Results + Status / History */}
      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_360px] gap-4 items-start">
        <section className="space-y-3 min-w-0">
          {searchMethod === 'live' ? (
            <>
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
                    <span className={`w-2 h-2 rounded-full ${cameraOn ? 'bg-red-500 animate-pulse' : 'bg-slate-500'}`} />
                    {cameraOn ? 'LIVE SEARCH' : 'STANDBY'}
                  </span>
                  {parsedTarget?.targetObject && (
                    <span className="px-2.5 py-1 rounded-md bg-black/80 border border-[#F29A4A]/40 text-[11px] font-mono text-[#F29A4A] uppercase">
                      Target: {parsedTarget.displayName}
                    </span>
                  )}
                  {cameraOn && matches.length > 0 && (
                    <span className="px-2.5 py-1 rounded-md bg-emerald-600/90 text-[11px] font-mono font-bold text-white">
                      {matches.length} {matches.length === 1 ? 'MATCH' : 'MATCHES'}
                    </span>
                  )}
                </div>

                {!cameraOn && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center text-center px-5 bg-[#101820]/90">
                    <div className="w-14 h-14 rounded-2xl bg-[#18232D] border border-white/10 flex items-center justify-center mb-3">
                      <CameraOff className="w-7 h-7 text-[#F29A4A]" />
                    </div>
                    <h4 className="text-base sm:text-lg font-semibold text-[#F4F5F6]">
                      {searchState === 'Camera Permission Required'
                        ? 'Camera Permission Required'
                        : 'Live Search Ready'}
                    </h4>
                    <p className="text-xs sm:text-sm text-[#AAB6BF] max-w-md mt-1 leading-relaxed">
                      {searchState === 'Camera Permission Required'
                        ? 'Tap Allow Camera below to grant permission and begin live visual search.'
                        : 'Ask NaviVision to find an object above, or tap a common item to start rear-camera search.'}
                    </p>
                    <div className="mt-4 flex flex-wrap justify-center gap-2">
                      <button
                        type="button"
                        onClick={() => void startCameraForSearch()}
                        className="min-h-[46px] inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-[#F29A4A] hover:bg-[#f5ad69] text-[#101820] font-semibold text-sm"
                      >
                        <Camera className="w-4 h-4" />
                        {searchState === 'Camera Permission Required' ? 'Allow Camera & Search' : 'Start Camera Search'}
                      </button>
                      <label className="min-h-[46px] inline-flex items-center gap-2 px-4 py-3 rounded-xl bg-[#18232D] border border-white/15 text-xs sm:text-sm cursor-pointer">
                        <Upload className="w-4 h-4 text-[#A5B4FC]" /> Photo Search Fallback
                        <input type="file" accept="image/*" capture="environment" onChange={handlePhotoFallback} className="hidden" />
                      </label>
                    </div>
                  </div>
                )}
              </div>

              {/* Camera Controls */}
              <div className="rounded-2xl border border-white/[0.08] bg-[#18232D] p-3.5 flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  {cameraOn ? (
                    <button
                      type="button"
                      onClick={() => stopLiveCameraAndSearch('Search Cancelled')}
                      className="min-h-[42px] inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-rose-600 text-white font-semibold text-xs sm:text-sm"
                    >
                      <Square className="w-4 h-4" /> Stop Camera
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void startCameraForSearch()}
                      className="min-h-[42px] inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#F29A4A] text-[#101820] font-semibold text-xs sm:text-sm"
                    >
                      <Camera className="w-4 h-4" /> Start Camera
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleSwitchCamera}
                    className="min-h-[42px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#101820] border border-white/10 text-xs sm:text-sm"
                  >
                    <SwitchCamera className="w-4 h-4" /> {facingMode === 'environment' ? 'Rear' : 'Front'}
                  </button>
                  {torchSupported && (
                    <button
                      type="button"
                      onClick={() => void toggleTorch()}
                      className={`min-h-[42px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border text-xs sm:text-sm ${
                        torchOn ? 'border-[#F29A4A] bg-[#F29A4A]/20 text-[#F29A4A]' : 'border-white/10 bg-[#101820] text-[#AAB6BF]'
                      }`}
                    >
                      <Flashlight className="w-4 h-4" /> {torchOn ? 'Light On' : 'Flashlight'}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void fetchModelStatus()}
                    className="min-h-[42px] inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#101820] border border-white/10 text-xs"
                  >
                    <RefreshCw className="w-3.5 h-3.5 text-[#F29A4A]" />
                    {detectionSource === 'open_vocabulary' || modelStatus.open_vocab_loaded
                      ? 'YOLO-World'
                      : 'COCO Fallback'}
                  </button>
                </div>

                <label className="flex items-center gap-2 text-xs text-[#AAB6BF]">
                  <span>Min Conf: <strong className="font-mono text-[#F29A4A]">{Math.round(confThresh * 100)}%</strong></span>
                  <input
                    type="range"
                    min={0.18}
                    max={0.75}
                    step={0.04}
                    value={confThresh}
                    onChange={(e) => setConfThresh(parseFloat(e.target.value))}
                    className="w-24 accent-[#F29A4A]"
                  />
                </label>
              </div>
            </>
          ) : (
            /* MEMORY SEARCH PANEL (Separate Last-Seen Search) */
            <div className="rounded-2xl border border-[#A5B4FC]/30 bg-[#18232D] p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="text-[11px] font-bold uppercase tracking-[0.16em] text-[#A5B4FC] flex items-center gap-1.5">
                    <Clock className="w-3.5 h-3.5" /> Personal Object Memory Search
                  </span>
                  <p className="text-xs text-[#AAB6BF] mt-0.5">
                    Searches saved observations from Find My Things — shows <strong>last observed location</strong>, not guaranteed current location.
                  </p>
                </div>
                {onNavigateToMemory && (
                  <button
                    type="button"
                    onClick={() => onNavigateToMemory(parsedTarget?.targetObject || commandInput)}
                    className="min-h-[36px] px-3 py-1.5 rounded-lg bg-[#101820] border border-white/10 text-xs text-[#A5B4FC]"
                  >
                    Open Full Memory
                  </button>
                )}
              </div>

              {memoryAnswer && (
                <div className="rounded-xl border border-[#F29A4A]/40 bg-[#F29A4A]/10 p-3.5 text-sm text-[#F4F5F6]">
                  {memoryAnswer}
                </div>
              )}

              {memoryBusy ? (
                <p className="text-xs text-[#AAB6BF] py-4">Searching saved observations...</p>
              ) : memoryMatches.length === 0 ? (
                <div className="rounded-xl bg-[#101820] border border-white/[0.06] p-5 text-center space-y-2">
                  <p className="text-xs text-[#AAB6BF]">
                    No saved memory found for this query yet.
                  </p>
                  {parsedTarget?.targetObject && (
                    <button
                      type="button"
                      onClick={() => void executeFindCommand(`Find my ${parsedTarget.displayName}`, 'live')}
                      className="min-h-[40px] inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#F29A4A] text-[#101820] font-semibold text-xs"
                    >
                      <Camera className="w-3.5 h-3.5" /> Search Live Camera for {capitalize(parsedTarget.displayName)}
                    </button>
                  )}
                </div>
              ) : (
                <ul className="space-y-2.5 max-h-96 overflow-y-auto pr-1">
                  {memoryMatches.map((m) => (
                    <li key={m.id} className="rounded-xl border border-white/[0.08] bg-[#101820] p-3.5 space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-sm text-[#F4F5F6] uppercase">{m.object}</span>
                        <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-[#A5B4FC]/15 text-[#A5B4FC]">
                          Last Observed: {new Date(m.timestamp).toLocaleString()}
                        </span>
                      </div>
                      <p className="text-xs text-[#AAB6BF]">
                        Position: <strong className="text-[#F4F5F6]">{m.position}</strong>
                        {m.user_label ? ` · Area: ${m.user_label}` : ''}
                      </p>
                      <p className="text-xs text-[#F4F5F6]/90">{m.scene}</p>
                      <div className="pt-1 flex justify-end">
                        <button
                          type="button"
                          onClick={() => void executeFindCommand(`Find my ${m.object}`, 'live')}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#18232D] border border-white/10 text-[11px] text-[#F29A4A]"
                        >
                          <Camera className="w-3 h-3" /> Verify in Live Camera
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </section>

        {/* Right Column: Live Matches + Spoken Feedback + Search History */}
        <aside className="space-y-4 min-w-0">
          {/* Spoken / Visual Match Status Card */}
          <div className="rounded-2xl border border-white/[0.08] bg-[#18232D] p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-bold uppercase tracking-[0.16em] text-[#F29A4A] flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5" /> Search Results
              </h4>
              <span className="text-[11px] font-mono text-[#AAB6BF]">
                {inferenceMs != null ? `${inferenceMs} ms` : modelStatus.device}
              </span>
            </div>

            {lastSpokenText && (
              <p className="rounded-xl bg-[#101820] border border-white/[0.07] px-3 py-2 text-xs text-[#F4F5F6]">
                <span className="text-[#F29A4A] font-semibold">Voice:</span> {lastSpokenText}
              </p>
            )}

            {searchMethod === 'live' && (
              matches.length === 0 ? (
                <p className="text-xs text-[#AAB6BF] py-3 text-center">
                  {searchState === 'Object Not Found'
                    ? 'I cannot see that object in the current view. Try moving the camera.'
                    : searchState === 'Searching'
                      ? 'Scanning frames for matching objects...'
                      : 'Ask or select an object to highlight it live.'}
                </p>
              ) : (
                <ul className="space-y-2 max-h-72 overflow-y-auto pr-1">
                  {matches.map((obj) => (
                    <li key={obj.track_id} className="rounded-xl border border-[#F29A4A]/35 bg-[#101820] p-3 space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="font-bold text-sm text-[#F4F5F6] uppercase truncate">{obj.class_name}</span>
                          <span className="text-[11px] font-mono px-1.5 py-0.5 rounded bg-[#F29A4A]/20 text-[#F29A4A]">
                            ID: {String(obj.track_id).padStart(2, '0')}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => void handleRememberMatch(obj)}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-[#18232D] border border-white/10 text-[10px] font-semibold text-[#F29A4A]"
                        >
                          <BookmarkPlus className="w-3 h-3" /> Save
                        </button>
                      </div>
                      <div className="flex items-center justify-between text-xs text-[#AAB6BF]">
                        <span>Pos: <strong className="text-[#F4F5F6]">{obj.position}</strong></span>
                        <span>Conf: <strong className="font-mono text-emerald-400">{Math.round(obj.confidence * 100)}%</strong></span>
                      </div>
                    </li>
                  ))}
                </ul>
              )
            )}

            <div className="pt-2 border-t border-white/[0.07] flex items-center gap-2 text-[11px] text-[#AAB6BF]">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              <span>Privacy-first: video frames are never stored; only session search logs stay in memory.</span>
            </div>
          </div>

          {/* Session Search History */}
          <div className="rounded-2xl border border-white/[0.08] bg-[#18232D] p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-bold uppercase tracking-[0.16em] text-[#A5B4FC] flex items-center gap-1.5">
                <History className="w-3.5 h-3.5" /> Search History
              </h4>
              {history.length > 0 && (
                <button
                  type="button"
                  onClick={() => persistHistory([])}
                  className="inline-flex items-center gap-1 text-[11px] text-[#AAB6BF] hover:text-rose-300"
                >
                  <Trash2 className="w-3 h-3" /> Clear
                </button>
              )}
            </div>

            {history.length === 0 ? (
              <p className="text-xs text-[#AAB6BF] py-2">Session searches appear here automatically.</p>
            ) : (
              <ul className="space-y-1.5 max-h-56 overflow-y-auto pr-1">
                {history.map((item) => (
                  <li
                    key={item.id}
                    className="rounded-lg bg-[#101820] border border-white/[0.06] px-3 py-2 text-xs flex items-center justify-between gap-2"
                  >
                    <button
                      type="button"
                      onClick={() => void executeFindCommand(item.query, item.method)}
                      className="text-left min-w-0 flex-1"
                    >
                      <p className="text-[#F4F5F6] font-medium truncate">{item.query}</p>
                      <p className="text-[11px] text-[#AAB6BF]">
                        <span className="uppercase font-mono">{item.method}</span> · {item.objectCategory} · {item.timestamp}
                      </p>
                    </button>
                    <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-[#18232D] border border-white/10 text-[#F29A4A] shrink-0">
                      {item.status}
                    </span>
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
