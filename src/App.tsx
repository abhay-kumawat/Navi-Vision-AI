import { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera, Volume2, VolumeX, Repeat, Search, ScanText,
  Eye, History, SlidersHorizontal, Loader2, Trash2, X, Square, Plus, Minus,
  BarChart3, Radio, Sparkles, Crosshair, FileText, ShieldAlert, Play, Pause,
  Gauge, Box, AudioLines, FlaskConical, SwitchCamera, Cctv,
  Home, Bookmark, Bus, Compass, HandHelping, Vibrate, Flashlight,
  Copy, Check, Upload, WifiOff, MoreHorizontal, Download,
} from 'lucide-react';
import type { AppUser, DetectedObject, FindSearchMethod, NavSection, SessionRecord } from './types';
import { apiFetch } from './lib/api';
import {
  attachCameraBackgroundRelease,
  captureVideoJpegBlob,
  getOffscreenCanvas,
  hasTorchSupport,
  openCameraStream,
  setTorchEnabled,
  stopCameraStream,
} from './lib/camera';
import { useOnlineStatus, usePwaInstall } from './lib/pwa';
import {
  speak,
  stopSpeech,
  setSpeechRate,
  subscribeSpeaking,
  unlockSpeech,
} from './lib/speech';
import { capitalize, describeScene as composeScene, summarize, cleanOcrText } from './lib/context';
import { closeModels, loadModels, detectObjectsSmart, classifyVisibleItems, readText, modelsReady, type ModelStatus } from './lib/vision';
import { supabase } from './lib/supabase';
import { useAuth } from './lib/auth';
import { AuthScreen, UserMenu } from './components/Auth';
import ErrorBoundary from './components/ErrorBoundary';
import HomeDashboard from './components/HomeDashboard';

const ImageLab = lazy(() => import('./components/ImageLab'));
const Analytics = lazy(() => import('./components/Analytics'));
const LiveObjectMonitor = lazy(() => import('./components/LiveObjectMonitor'));
const FindAnythingView = lazy(() => import('./components/FindAnythingView'));
const CompanionView = lazy(() => import('./components/CompanionView'));
const MemoryView = lazy(() => import('./components/MemoryView'));
const AwarenessView = lazy(() => import('./components/AwarenessView'));
const TravelView = lazy(() => import('./components/TravelView'));
const HelperView = lazy(() => import('./components/HelperView'));
const CampusGuideView = lazy(() => import('./components/CampusGuideView'));
const MomentsView = lazy(() => import('./components/MomentsView'));

type ReaderMode = 'objects' | 'text' | 'scene' | 'search';
type SampleScene = 'street' | 'document';

const DETECT_INTERVAL = 450;

const STREET_SAMPLE_OBJECTS: DetectedObject[] = [
  {
    class: 'Pedestrian crossing',
    score: 0.98,
    bbox: [200, 60, 240, 120],
    position: 'Center',
    distance: '2.1 meters',
  },
  {
    class: 'Park bench',
    score: 0.95,
    bbox: [80, 180, 180, 110],
    position: 'Front-left',
    distance: '1.4 meters',
  },
  {
    class: 'Curbside step down',
    score: 0.91,
    bbox: [360, 250, 210, 100],
    position: 'Immediate front',
    distance: '0.9 meters',
  },
];

const STREET_SAMPLE_NARRATION =
  'A pedestrian crossing is ahead, with a bench to your left and a curb step in front.';

const DOCUMENT_SAMPLE_TEXT =
  'City Transit — Platform 2. Express train departs at 10:15 AM. Please stand behind the yellow line and mind the gap when boarding.';

interface MemoryEntry { class: string; position: string; at: number }

const SIDEBAR_ITEMS: Array<{ id: NavSection; label: string; icon: typeof Home }> = [
  { id: 'home', label: 'Home', icon: Home },
  { id: 'companion', label: 'Live Companion', icon: Radio },
  { id: 'monitor', label: 'Live Object Monitor', icon: Cctv },
  { id: 'find', label: 'Find Anything', icon: Crosshair },
  { id: 'memory', label: 'Find My Things', icon: Bookmark },
  { id: 'reader', label: 'Smart Reader', icon: ScanText },
  { id: 'travel', label: 'Smart Travel', icon: Bus },
  { id: 'awareness', label: 'Smart Awareness', icon: Vibrate },
  { id: 'campus', label: 'Campus Guide', icon: Compass },
  { id: 'helper', label: 'Ask My Helper', icon: HandHelping },
  { id: 'moments', label: 'My Visual Moments', icon: Bookmark },
  { id: 'lab', label: 'Image Intelligence Lab', icon: FlaskConical },
  { id: 'settings', label: 'Settings', icon: SlidersHorizontal },
];

const MORE_SHEET_ITEMS: Array<{ id: NavSection; label: string; sub: string; icon: typeof Home }> = [
  { id: 'monitor', label: 'Live Object Monitor', sub: 'CCTV YOLO + ByteTrack', icon: Cctv },
  { id: 'travel', label: 'Smart Travel', sub: 'Buses, signs, currency', icon: Bus },
  { id: 'awareness', label: 'Smart Awareness', sub: 'Audio & vibration cues', icon: Vibrate },
  { id: 'memory', label: 'Find My Things', sub: 'Saved object memory', icon: Bookmark },
  { id: 'campus', label: 'Campus Guide', sub: 'ArUco & QR waypoints', icon: Compass },
  { id: 'helper', label: 'Ask My Helper', sub: 'Trusted contact share', icon: HandHelping },
  { id: 'moments', label: 'My Visual Moments', sub: 'Saved visual notes', icon: Sparkles },
  { id: 'lab', label: 'Image Intelligence Lab', sub: 'CV filter pipeline', icon: FlaskConical },
  { id: 'settings', label: 'Settings', sub: 'Voice, contrast, privacy', icon: SlidersHorizontal },
];

function SectionFallback() {
  return (
    <div className="rounded-2xl border border-white/[0.08] bg-[#18232D] p-10 flex items-center justify-center gap-3 text-sm text-[#AAB6BF]">
      <Loader2 className="w-5 h-5 text-[#F29A4A] animate-spin" />
      Loading module...
    </div>
  );
}

export default function App() {
  const { user, loading } = useAuth();

  if (loading) {
    return (
      <div className="min-h-[100dvh] bg-[#101820] flex items-center justify-center">
        <Loader2 className="w-8 h-8 text-[#F29A4A] animate-spin" />
      </div>
    );
  }

  if (!user) {
    return <AuthScreen />;
  }

  return <AppShell user={user} />;
}

function AppShell({ user }: { user: AppUser }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const ocrCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const loopRef = useRef<number | null>(null);
  const lastSpokenRef = useRef<string>('');
  const memoryRef = useRef<Map<string, MemoryEntry>>(new Map());

  const isOnline = useOnlineStatus();
  const { canPromptInstall, promptInstall } = usePwaInstall();

  const [section, setSection] = useState<NavSection>('home');
  const [moreOpen, setMoreOpen] = useState(false);
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  const [companionQuestion, setCompanionQuestion] = useState<string | null>(null);
  const [memoryQuery, setMemoryQuery] = useState<string | null>(null);
  const [findCommand, setFindCommand] = useState<{ text: string; method?: FindSearchMethod } | null>(null);
  const [backendStatusLabel, setBackendStatusLabel] = useState('Checking...');

  // Accessibility & Privacy Settings
  const [largeText, setLargeText] = useState(false);
  const [highContrast, setHighContrast] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(false);
  const [voiceFirstMode, setVoiceFirstMode] = useState(true);
  const [memoryEnabled, setMemoryEnabled] = useState(true);

  // Smart Reader / Camera State
  const [cameraOn, setCameraOn] = useState(false);
  const [cameraDenied, setCameraDenied] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [modelStatus, setModelStatus] = useState<ModelStatus>('idle');
  const [loadMsg, setLoadMsg] = useState('');
  const [mode, setMode] = useState<ReaderMode>('scene');
  const [enhanceOcr, setEnhanceOcr] = useState(true);
  const [copiedOcr, setCopiedOcr] = useState(false);
  const [ocrBusy, setOcrBusy] = useState(false);
  const [sampleScene, setSampleScene] = useState<SampleScene>('street');
  const [sampleTriggered, setSampleTriggered] = useState(false);
  const [speakingEnabled, setSpeakingEnabled] = useState(true);
  const [isSpeakingNow, setIsSpeakingNow] = useState(false);
  const [rate, setRate] = useState(1);
  const [objects, setObjects] = useState<DetectedObject[]>([]);
  const [lastResponse, setLastResponse] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResult, setSearchResult] = useState<string | null>(null);
  const [ocrText, setOcrText] = useState('');
  const [history, setHistory] = useState<SessionRecord[]>([]);
  const [showHistory, setShowHistory] = useState(false);
  const [showImageLab, setShowImageLab] = useState(false);
  const [showAnalytics, setShowAnalytics] = useState(false);
  const [fps, setFps] = useState(0);

  const speakingEnabledRef = useRef(speakingEnabled);
  useEffect(() => { speakingEnabledRef.current = speakingEnabled; }, [speakingEnabled]);

  useEffect(() => subscribeSpeaking(setIsSpeakingNow), []);

  // Hide mobile bottom navigation when virtual keyboard opens
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const onResize = () => {
      setKeyboardOpen(vv.height < window.innerHeight * 0.76);
    };
    vv.addEventListener('resize', onResize);
    return () => vv.removeEventListener('resize', onResize);
  }, []);

  useEffect(() => {
    apiFetch('/api/models/status', {}, 6000)
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { status?: string; model?: string; device?: string } | null) => {
        if (d?.status === 'ready') {
          setBackendStatusLabel(`${d.model ?? 'YOLO'} · ${d.device ?? 'CPU'}`);
        } else if (d?.status) {
          setBackendStatusLabel(d.status);
        } else {
          setBackendStatusLabel('Offline');
        }
      })
      .catch(() => setBackendStatusLabel('Offline'));
  }, [isOnline]);

  const announce = useCallback((text: string, kind: SessionRecord['kind'], objs: DetectedObject[] | null, latencyMs?: number) => {
    setLastResponse(text);
    lastSpokenRef.current = text;
    if (speakingEnabledRef.current) speak(text);
    if (user?.provider === 'supabase' && supabase) {
      supabase.from('assistant_sessions').insert({ kind, content: text, objects: objs, latency_ms: latencyMs ?? null }).then(() => {});
    } else {
      const id =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      const localRecord: SessionRecord = {
        id,
        kind,
        content: text,
        objects: objs,
        latency_ms: latencyMs ?? null,
        created_at: new Date().toISOString(),
      };
      setHistory((prev) => {
        const next = [localRecord, ...prev].slice(0, 30);
        if (user?.provider === 'clerk' || user?.provider === 'local') {
          localStorage.setItem(`navivision_history_${user.id}`, JSON.stringify(next));
        }
        return next;
      });
    }
  }, [user]);

  useEffect(() => {
    if (!user) {
      setHistory([]);
      return;
    }
    if (user.provider === 'clerk' || user.provider === 'local') {
      try {
        const saved = localStorage.getItem(`navivision_history_${user.id}`);
        const parsed = saved ? (JSON.parse(saved) as unknown) : [];
        setHistory(Array.isArray(parsed) ? (parsed as SessionRecord[]) : []);
      } catch {
        setHistory([]);
      }
      return;
    }
    if (!supabase) return;
    supabase
      .from('assistant_sessions')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(30)
      .then(({ data }) => { if (data) setHistory(data as SessionRecord[]); });
  }, [user]);

  const loadModelsNow = useCallback(async () => {
    if (modelStatus === 'loading' || modelStatus === 'ready') return;
    setModelStatus('loading');
    try {
      await loadModels(setLoadMsg);
      setModelStatus('ready');
    } catch (err) {
      console.error(err);
      setLoadMsg('Browser fallback models unavailable offline.');
      setModelStatus('error');
    }
  }, [modelStatus]);

  // Lazy-load browser fallback models only when Smart Reader is opened
  useEffect(() => {
    if (section === 'reader' && modelStatus === 'idle') {
      void loadModelsNow();
    }
  }, [section, modelStatus, loadModelsNow]);

  const stopCamera = useCallback(() => {
    stopCameraStream(streamRef.current, videoRef.current);
    streamRef.current = null;
    setCameraOn(false);
    setTorchSupported(false);
    setTorchOn(false);
    setObjects([]);
    if (canvasRef.current) {
      const ctx = canvasRef.current.getContext('2d');
      ctx?.clearRect(0, 0, canvasRef.current.width, canvasRef.current.height);
    }
  }, []);

  useEffect(() => {
    const videoEl = videoRef.current;
    const detach = attachCameraBackgroundRelease(stopCamera);
    return () => {
      detach();
      stopCameraStream(streamRef.current, videoEl);
      streamRef.current = null;
      stopSpeech();
      void closeModels();
    };
  }, [stopCamera]);

  const lastClassesRef = useRef('');
  const lastSearchSpokeRef = useRef(0);
  const lastPassMsRef = useRef(0);

  const runDetectionPass = useCallback(async () => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas || video.readyState < 2) return;

    const frameW = video.videoWidth || 640;
    const frameH = video.videoHeight || 480;
    const passStart = performance.now();

    try {
      let detected = await detectObjectsSmart(video, 0.3);
      if (detected.length === 0 || (mode === 'search' && searchQuery && !detected.some((d) => d.class.toLowerCase().includes(searchQuery.toLowerCase())))) {
        const extra = await classifyVisibleItems(video, 3);
        if (detected.length === 0 && extra.length > 0) {
          detected = extra.map((item) => ({
            class: item.className,
            score: item.probability,
            bbox: [frameW * 0.15, frameH * 0.15, frameW * 0.7, frameH * 0.7] as [number, number, number, number],
            position: 'center',
            distance: 'Scene/item recognition',
          }));
        } else if (mode === 'search' && searchQuery && extra.length > 0) {
          const target = searchQuery.trim().toLowerCase();
          const matchedExtra = extra.find((e) => e.className.toLowerCase().includes(target));
          if (matchedExtra) {
            detected = [
              ...detected,
              {
                class: matchedExtra.className,
                score: matchedExtra.probability,
                bbox: [frameW * 0.15, frameH * 0.15, frameW * 0.7, frameH * 0.7] as [number, number, number, number],
                position: 'center',
                distance: 'Item recognition',
              },
            ];
          }
        }
      }

      const passMs = Math.round(performance.now() - passStart);
      lastPassMsRef.current = passMs;
      setObjects(detected);

      const now = Date.now();
      for (const obj of detected) {
        memoryRef.current.set(obj.class, { class: obj.class, position: obj.position, at: now });
      }

      const ctx = canvas.getContext('2d');
      if (ctx) {
        canvas.width = frameW;
        canvas.height = frameH;
        ctx.clearRect(0, 0, frameW, frameH);
        for (const obj of detected) {
          const [x, y, w, h] = obj.bbox;
          const searching = mode === 'search' && searchQuery && obj.class.toLowerCase().includes(searchQuery.toLowerCase());
          ctx.strokeStyle = searching ? '#A5B4FC' : '#F29A4A';
          ctx.lineWidth = searching ? 5 : 3;
          ctx.strokeRect(x, y, w, h);
          ctx.fillStyle = searching ? 'rgba(165,180,252,0.92)' : 'rgba(242,154,74,0.92)';
          const label = `${Math.round(obj.score * 100)}% ${obj.class}`;
          ctx.font = 'bold 16px system-ui';
          const tw = ctx.measureText(label).width;
          ctx.fillRect(x, Math.max(0, y - 26), tw + 14, 26);
          ctx.fillStyle = '#101820';
          ctx.fillText(label, x + 7, Math.max(19, y - 7));
        }
      }

      if (mode === 'objects') {
        const classes = detected.map((d) => d.class).sort().join(',');
        if (classes && classes !== lastClassesRef.current) {
          lastClassesRef.current = classes;
          const summary = detected.length
            ? `${capitalize(summarize(detected))} in view${detected.some((d) => d.position === 'center') ? ', near the center' : ''}.`
            : 'No familiar objects in view.';
          announce(summary, 'objects', detected, passMs);
        }
      } else if (mode === 'scene') {
        const classes = detected.map((d) => d.class).sort().join(',');
        if (classes && classes !== lastClassesRef.current) {
          lastClassesRef.current = classes;
          announce(composeScene(detected, frameW, frameH), 'scene', detected, passMs);
        }
      } else if (mode === 'search' && searchQuery) {
        const match = detected.find((d) => d.class.toLowerCase().includes(searchQuery.toLowerCase()));
        if (match && Date.now() - lastSearchSpokeRef.current > 5000) {
          lastSearchSpokeRef.current = Date.now();
          announce(`${capitalize(match.class)} detected ${match.position} of the view.`, 'search', detected, passMs);
        }
      }
    } catch (err) {
      console.error('Detection pass failed', err);
    }
  }, [mode, searchQuery, announce]);

  useEffect(() => {
    if (!cameraOn || section !== 'reader') return;
    let cancelled = false;
    let frames = 0;
    const start = Date.now();
    const tick = async () => {
      if (cancelled) return;
      await runDetectionPass();
      frames++;
      loopRef.current = window.setTimeout(tick, DETECT_INTERVAL);
    };
    tick();
    const fpsTimer = window.setInterval(() => {
      setFps(Math.round((frames / ((Date.now() - start) / 1000)) * 10) / 10);
    }, 2000);
    return () => {
      cancelled = true;
      if (loopRef.current) clearTimeout(loopRef.current);
      clearInterval(fpsTimer);
    };
  }, [cameraOn, section, runDetectionPass]);

  const navigateTo = (next: NavSection) => {
    if (next !== 'reader' && cameraOn) {
      stopCamera();
    }
    if (next === 'lab') {
      setShowImageLab(true);
    }
    setSection(next);
    setMoreOpen(false);
  };

  const startCamera = async (overrideFacing?: 'environment' | 'user') => {
    unlockSpeech();
    setCameraDenied(false);
    setCameraError(null);
    const targetFacing = overrideFacing ?? facingMode;
    try {
      stopCameraStream(streamRef.current, videoRef.current);
      const stream = await openCameraStream(targetFacing, () => {
        setCameraError('Camera disconnected.');
        stopCamera();
      });
      streamRef.current = stream;
      setTorchSupported(hasTorchSupport(stream));
      setTorchOn(false);
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        setCameraOn(true);
        setSampleTriggered(false);
        await videoRef.current.play().catch(() => {});
      }
      announce(
        overrideFacing
          ? `Switched to ${targetFacing === 'environment' ? 'rear' : 'front'} camera.`
          : 'Camera started. NaviVision is watching.',
        'scene',
        null
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Camera access unavailable.';
      setCameraOn(false);
      setCameraDenied(true);
      setCameraError(msg);
      setLastResponse(msg);
    }
  };

  const openReaderWithMode = (readerMode: ReaderMode) => {
    setMode(readerMode);
    navigateTo('reader');
    if ((readerMode === 'objects' || readerMode === 'search' || readerMode === 'text') && !cameraOn) {
      void startCamera();
    }
  };

  const flipCamera = () => {
    const next = facingMode === 'environment' ? 'user' : 'environment';
    setFacingMode(next);
    if (cameraOn) void startCamera(next);
  };

  const toggleTorch = async () => {
    const next = !torchOn;
    const ok = await setTorchEnabled(streamRef.current, next);
    if (ok) setTorchOn(next);
  };

  const runSampleStreet = () => {
    unlockSpeech();
    setSampleScene('street');
    setSampleTriggered(true);
    setMode('scene');
    setOcrText('');
    setObjects(STREET_SAMPLE_OBJECTS);
    announce(STREET_SAMPLE_NARRATION, 'scene', STREET_SAMPLE_OBJECTS);
  };

  const runSampleDocument = () => {
    unlockSpeech();
    setSampleScene('document');
    setSampleTriggered(true);
    setMode('text');
    setObjects([]);
    setOcrText(DOCUMENT_SAMPLE_TEXT);
    announce(`The text reads: ${DOCUMENT_SAMPLE_TEXT}`, 'text', null);
  };

  const readOcrFromBlob = async (blob: Blob) => {
    setOcrBusy(true);
    const t0 = performance.now();
    try {
      const form = new FormData();
      form.append('file', blob, 'document.jpg');
      form.append('enhance', String(enhanceOcr));
      const res = await apiFetch('/api/ocr/read', { method: 'POST', body: form });
      if (res.ok) {
        const data = (await res.json()) as { text?: string; ocr_ms?: number };
        const cleaned = cleanOcrText(data.text ?? '');
        setOcrText(cleaned);
        const ms = Math.round(data.ocr_ms ?? performance.now() - t0);
        if (cleaned.length < 2) {
          announce('No readable text found. Move closer or turn on the flashlight.', 'text', null, ms);
        } else {
          const preview = cleaned.length > 300 ? `${cleaned.slice(0, 300)}...` : cleaned;
          announce(`The text reads: ${preview}`, 'text', null, ms);
        }
        return true;
      }
    } catch {
      // Fall back to browser Tesseract below if online backend OCR fails
    } finally {
      setOcrBusy(false);
    }
    return false;
  };

  const handleReadText = async () => {
    unlockSpeech();
    if (!cameraOn) {
      runSampleDocument();
      return;
    }
    const video = videoRef.current;
    if (!video) return;
    announce('Reading text, please hold still.', 'text', null);

    const canvas = getOffscreenCanvas(ocrCanvasRef);
    const blob = await captureVideoJpegBlob(video, canvas, 1280, 0.85);
    if (blob) {
      const backendOk = await readOcrFromBlob(blob);
      if (backendOk) return;
    }

    if (!modelsReady()) {
      announce('OCR backend unreachable and browser OCR is still loading.', 'text', null);
      return;
    }
    const t0 = performance.now();
    try {
      const raw = await readText(video, canvas);
      const cleaned = cleanOcrText(raw);
      const ocrMs = Math.round(performance.now() - t0);
      setOcrText(cleaned);
      if (cleaned.length < 3) {
        announce('No readable text found. Move closer to the sign or document.', 'text', null, ocrMs);
      } else {
        const preview = cleaned.length > 300 ? cleaned.slice(0, 300) + '...' : cleaned;
        announce(`The text reads: ${preview}`, 'text', null, ocrMs);
      }
    } catch {
      announce('Text reading failed. Please try again.', 'text', null);
    }
  };

  const handleFileFallback = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    unlockSpeech();
    if (mode === 'text') {
      await readOcrFromBlob(file);
      return;
    }
    try {
      const form = new FormData();
      form.append('file', file);
      form.append('conf', '0.3');
      const res = await apiFetch('/api/detect', { method: 'POST', body: form });
      if (!res.ok) throw new Error('Detection failed');
      const data = (await res.json()) as {
        detections: Array<{ class_name: string; confidence: number; position: string; bbox: [number, number, number, number] }>;
      };
      const mapped: DetectedObject[] = (data.detections ?? []).map((d) => ({
        class: d.class_name,
        score: d.confidence,
        bbox: d.bbox,
        position: d.position,
      }));
      setObjects(mapped);
      const summary = mapped.length
        ? `${capitalize(summarize(mapped))} detected.`
        : 'No familiar objects detected in that photo.';
      announce(summary, 'objects', mapped);
    } catch (err) {
      setCameraError(err instanceof Error ? err.message : 'Photo upload failed.');
    }
  };

  const handleCopyOcr = async () => {
    if (!ocrText) return;
    try {
      await navigator.clipboard.writeText(ocrText);
      setCopiedOcr(true);
      window.setTimeout(() => setCopiedOcr(false), 2000);
    } catch {
      // ignore clipboard denial
    }
  };

  const handleDescribeScene = () => {
    unlockSpeech();
    if (!cameraOn) {
      if (sampleScene === 'document' && mode === 'text') runSampleDocument();
      else runSampleStreet();
      return;
    }
    const video = videoRef.current;
    if (!video) return;
    const frameW = video.videoWidth || 640;
    const frameH = video.videoHeight || 480;
    const desc = composeScene(objects, frameW, frameH);
    announce(desc, 'scene', objects, lastPassMsRef.current);
  };

  const handleSearch = () => {
    unlockSpeech();
    if (!searchQuery.trim()) return;
    const target = searchQuery.trim().toLowerCase();
    const activeObjects = cameraOn ? objects : STREET_SAMPLE_OBJECTS;
    const match = activeObjects.find((o) => o.class.toLowerCase().includes(target));
    setSearchResult(match ? `${capitalize(match.class)} found` : `Searching for ${target}...`);
    window.setTimeout(() => setSearchResult(null), 5000);
    if (match) {
      announce(`${capitalize(match.class)} detected ${match.position}.`, 'search', activeObjects, lastPassMsRef.current);
    } else {
      const mem = memoryRef.current.get(target);
      if (mem && Date.now() - mem.at < 5 * 60 * 1000) {
        const seconds = Math.round((Date.now() - mem.at) / 1000);
        announce(`No ${target} in view right now, but it was seen ${mem.position} about ${seconds < 10 ? 'just now' : seconds + ' seconds ago'}.`, 'memory', null);
      } else {
        announce(`No ${target} in view. Try pointing the camera slowly around the room.`, 'search', null);
      }
    }
  };

  const handleRepeat = () => {
    unlockSpeech();
    if (lastSpokenRef.current) speak(lastSpokenRef.current);
    else if (!cameraOn) handleDescribeScene();
    else speak('No previous response yet.');
  };

  const handlePlayPause = () => {
    if (isSpeakingNow) stopSpeech();
    else handleRepeat();
  };

  const clearHistory = async () => {
    if (user?.provider === 'supabase' && supabase) {
      await supabase.from('assistant_sessions').delete().neq('id', '00000000-0000-0000-0000-000000000000');
    } else if (user?.provider === 'clerk' || user?.provider === 'local') {
      localStorage.removeItem(`navivision_history_${user.id}`);
    }
    setHistory([]);
  };

  const cycleRate = () => {
    const presets = [0.8, 1.0, 1.2, 1.5, 1.8];
    const idx = presets.findIndex((p) => Math.abs(p - rate) < 0.05);
    const next = presets[(idx + 1) % presets.length];
    setRate(next);
    setSpeechRate(next);
    if (speakingEnabledRef.current) speak(`Speech speed ${next}x`);
  };

  const changeRate = (delta: number) => {
    const next = Math.min(2, Math.max(0.5, Math.round((rate + delta) * 10) / 10));
    setRate(next);
    setSpeechRate(next);
    if (speakingEnabledRef.current) speak(`Speech speed ${next}x`);
  };

  const handleGlobalAssistant = (rawText: string) => {
    const q = rawText.trim();
    if (!q) return;
    unlockSpeech();
    const low = q.toLowerCase();

    if (low.includes('last see') || low.includes('last saw') || low.includes('last seen') || low.includes('did i leave')) {
      setFindCommand({ text: q, method: 'memory' });
      navigateTo('find');
      return;
    }
    if (
      low.includes('find') ||
      low.includes('locate') ||
      low.includes('search for') ||
      low.includes('look for') ||
      low.includes('where is') ||
      low.includes('where are') ||
      low.includes('keys') ||
      low.includes('wallet') ||
      low.includes('bottle')
    ) {
      setFindCommand({ text: q, method: 'live' });
      navigateTo('find');
      return;
    }
    if (low.includes('helper') || low.includes('contact')) {
      navigateTo('helper');
      return;
    }
    if (low.includes('campus') || low.includes('computer lab') || low.includes('library') || low.includes('navigate')) {
      navigateTo('campus');
      return;
    }
    if (low.includes('bus') || low.includes('train') || low.includes('railway') || low.includes('rupee') || low.includes('currency')) {
      navigateTo('travel');
      return;
    }
    if (low.includes('read') || low.includes('sign')) {
      openReaderWithMode('text');
      return;
    }
    setCompanionQuestion(q);
    navigateTo('companion');
  };

  const activeList = cameraOn ? objects : sampleTriggered && sampleScene === 'street' ? STREET_SAMPLE_OBJECTS : [];
  const insightTitle =
    mode === 'text' ? 'Smart OCR Reader' : mode === 'objects' ? 'Object awareness' : mode === 'search' ? 'Find Anything' : 'Scene narration';
  const primaryCtaLabel =
    mode === 'text' ? 'Capture & Read' : mode === 'search' ? 'Scan & Find' : 'Capture & Describe';

  const isMoreActive = ['monitor', 'travel', 'awareness', 'memory', 'campus', 'helper', 'moments', 'lab', 'settings'].includes(section);

  return (
    <div
      className={`min-h-[100dvh] flex flex-col ${
        highContrast ? 'bg-black text-white' : 'bg-[#101820] text-[#F4F5F6]'
      } ${largeText ? 'text-base sm:text-lg' : ''} ${reducedMotion ? 'motion-reduce:transition-none' : ''}`}
    >
      {/* Top Header */}
      <header className="border-b border-white/[0.08] bg-[#101820]/95 backdrop-blur sticky top-0 z-30 pt-[env(safe-area-inset-top)]">
        <div className="px-3.5 sm:px-6 py-3 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-[#F29A4A] text-[#101820] flex items-center justify-center shadow-md shadow-[#F29A4A]/20 shrink-0">
              <Eye className="w-5 h-5 stroke-[2.2]" />
            </div>
            <div className="min-w-0">
              <h1 className="font-bold text-sm sm:text-lg leading-tight tracking-tight truncate">
                NaviVision <span className="text-[#F29A4A]">AI</span>
              </h1>
              <p className="hidden sm:block text-[10px] tracking-[0.2em] uppercase text-[#AAB6BF]">
                Your World. Understood.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1 sm:gap-2">
            <span
              className={`hidden md:inline-flex items-center gap-2 text-xs font-medium px-3 py-1.5 rounded-full border ${
                isOnline && backendStatusLabel !== 'Offline'
                  ? 'border-emerald-500/35 text-emerald-400 bg-emerald-500/10'
                  : 'border-amber-400/35 text-amber-300 bg-amber-400/10'
              }`}
            >
              <span className={`w-2 h-2 rounded-full ${isOnline && backendStatusLabel !== 'Offline' ? 'bg-emerald-400' : 'bg-amber-400'}`} />
              {isOnline ? backendStatusLabel : 'Offline'}
            </span>

            <button
              onClick={() => setShowImageLab(true)}
              className="hidden sm:flex min-w-[40px] min-h-[40px] items-center justify-center p-2 rounded-lg text-[#AAB6BF] hover:text-[#F4F5F6] hover:bg-white/[0.06]"
              aria-label="Image Intelligence Lab"
              title="Image Intelligence Lab"
            >
              <FlaskConical className="w-4 h-4" />
            </button>
            <button
              onClick={() => setShowAnalytics(true)}
              className="min-w-[40px] min-h-[40px] flex items-center justify-center p-2 rounded-lg text-[#AAB6BF] hover:text-[#F4F5F6] hover:bg-white/[0.06]"
              aria-label="Analytics"
              title="Analytics"
            >
              <BarChart3 className="w-4 h-4" />
            </button>
            <button
              onClick={() => setShowHistory((v) => !v)}
              className="min-w-[40px] min-h-[40px] flex items-center justify-center p-2 rounded-lg text-[#AAB6BF] hover:text-[#F4F5F6] hover:bg-white/[0.06]"
              aria-label="Response History"
              title="Response History"
            >
              <History className="w-4 h-4" />
            </button>

            <UserMenu user={user} />
          </div>
        </div>

        {/* Offline Status Banner */}
        {!isOnline && (
          <div className="bg-amber-500/15 border-t border-amber-500/30 px-4 py-2 text-xs text-amber-200 flex items-center justify-center gap-2 text-center">
            <WifiOff className="w-3.5 h-3.5 shrink-0" />
            <span>
              Offline mode — App shell &amp; saved notes are available. Online AI vision &amp; backend APIs require a connection.
            </span>
          </div>
        )}
      </header>

      <div className="flex-1 flex relative">
        {/* Desktop Sidebar Navigation (lg+) */}
        <aside
          aria-label="Desktop navigation"
          className="hidden lg:block sticky top-[65px] left-0 h-[calc(100dvh-65px)] w-64 shrink-0 border-r border-white/[0.08] bg-[#101820] p-3 overflow-y-auto"
        >
          <nav className="space-y-1">
            {SIDEBAR_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = section === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => navigateTo(item.id)}
                  className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-medium transition-colors text-left ${
                    active
                      ? 'bg-[#F29A4A] text-[#101820] font-semibold shadow-md shadow-[#F29A4A]/15'
                      : 'text-[#AAB6BF] hover:bg-[#18232D] hover:text-[#F4F5F6]'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}
          </nav>
        </aside>

        {/* Main Workspace */}
        <div className="flex-1 min-w-0 flex flex-col">
          <main className="flex-1 max-w-6xl w-full mx-auto px-3.5 sm:px-6 py-4 sm:py-6 pb-24 lg:pb-8">
            {section === 'home' && (
              <HomeDashboard
                onNavigate={navigateTo}
                onOpenReaderMode={openReaderWithMode}
                onAskAssistant={handleGlobalAssistant}
                backendStatus={isOnline ? backendStatusLabel : 'Offline'}
                userName={user?.name}
                voiceEnabled={speakingEnabled}
                onToggleVoice={() => setSpeakingEnabled((v) => !v)}
              />
            )}

            <ErrorBoundary>
              <Suspense fallback={<SectionFallback />}>
                {section === 'companion' && (
                  <CompanionView
                    externalQuestion={companionQuestion}
                    onClearExternalQuestion={() => setCompanionQuestion(null)}
                    onNavigate={navigateTo}
                    memoryEnabled={memoryEnabled}
                  />
                )}

                {section === 'monitor' && (
                  <LiveObjectMonitor onCameraActivated={() => { if (cameraOn) stopCamera(); }} />
                )}

                {section === 'find' && (
                  <FindAnythingView
                    initialCommand={findCommand?.text}
                    initialMethod={findCommand?.method}
                    onClearInitial={() => setFindCommand(null)}
                    onCameraActivated={() => { if (cameraOn) stopCamera(); }}
                    onNavigateToMemory={(mq) => {
                      if (mq) setMemoryQuery(mq);
                      navigateTo('memory');
                    }}
                  />
                )}

                {section === 'memory' && (
                  <MemoryView
                    memoryEnabled={memoryEnabled}
                    onToggleMemoryEnabled={setMemoryEnabled}
                    initialQuery={memoryQuery}
                    onClearInitialQuery={() => setMemoryQuery(null)}
                  />
                )}

                {section === 'travel' && <TravelView />}
                {section === 'awareness' && <AwarenessView />}
                {section === 'campus' && <CampusGuideView />}
                {section === 'helper' && <HelperView />}
                {section === 'moments' && <MomentsView />}
              </Suspense>
            </ErrorBoundary>

            {section === 'lab' && (
              <div className="rounded-2xl border border-white/[0.08] bg-[#18232D] p-6 text-center space-y-3">
                <FlaskConical className="w-10 h-10 text-[#F29A4A] mx-auto" />
                <h3 className="text-xl font-bold text-[#F4F5F6]">Image Intelligence Lab</h3>
                <p className="text-sm text-[#AAB6BF] max-w-md mx-auto">
                  Test classical computer vision algorithms (CLAHE, Median Filter, Adaptive Thresholding, Canny Edge Detection) on a live frame.
                </p>
                <button
                  type="button"
                  onClick={() => setShowImageLab(true)}
                  className="min-h-[44px] px-5 py-2.5 rounded-xl bg-[#F29A4A] text-[#101820] font-semibold text-sm"
                >
                  Open Image Intelligence Lab
                </button>
              </div>
            )}

            {section === 'settings' && (
              <div className="max-w-2xl space-y-4">
                <div className="rounded-2xl border border-white/[0.08] bg-[#18232D] p-5 sm:p-6 space-y-5 text-sm">
                  <div>
                    <h3 className="text-lg font-bold text-[#F4F5F6]">Settings, Privacy &amp; Accessibility</h3>
                    <p className="text-xs text-[#AAB6BF] mt-0.5">
                      Customize voice feedback, accessibility display options, and memory controls.
                    </p>
                  </div>

                  <div>
                    <h4 className="font-medium mb-2 text-[#F4F5F6]">Speech Speed ({rate.toFixed(1)}x)</h4>
                    <div className="flex items-center gap-3">
                      <button onClick={() => changeRate(-0.1)} className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl bg-[#101820]" aria-label="Slower speech">
                        <Minus className="w-4 h-4" />
                      </button>
                      <input
                        type="range"
                        min="0.5"
                        max="2"
                        step="0.1"
                        value={rate}
                        onChange={(e) => {
                          const v = parseFloat(e.target.value);
                          setRate(v);
                          setSpeechRate(v);
                        }}
                        className="flex-1 accent-[#F29A4A]"
                      />
                      <button onClick={() => changeRate(0.1)} className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl bg-[#101820]" aria-label="Faster speech">
                        <Plus className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  <div className="grid sm:grid-cols-2 gap-3">
                    <SettingToggle label="Voice Feedback" enabled={speakingEnabled} onToggle={() => setSpeakingEnabled((v) => !v)} />
                    <SettingToggle label="Voice-First Mode" enabled={voiceFirstMode} onToggle={() => setVoiceFirstMode((v) => !v)} />
                    <SettingToggle label="Large Text" enabled={largeText} onToggle={() => setLargeText((v) => !v)} />
                    <SettingToggle label="High Contrast" enabled={highContrast} onToggle={() => setHighContrast((v) => !v)} />
                    <SettingToggle label="Reduced Motion" enabled={reducedMotion} onToggle={() => setReducedMotion((v) => !v)} />
                    <SettingToggle label="Personal Object Memory" enabled={memoryEnabled} onToggle={() => setMemoryEnabled((v) => !v)} />
                  </div>

                  <div className="pt-2 border-t border-white/10 text-xs text-[#AAB6BF] leading-relaxed">
                    NaviVision AI activates your camera only on explicit user tap, releases all tracks when backgrounded, and does not perform facial recognition or identity tracking.
                  </div>
                </div>
              </div>
            )}

            {/* Mobile-First Smart Reader & OCR (Camera / Text Reader / Scene / Find Anything) */}
            {section === 'reader' && (
              <div className="space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
                  <div>
                    <p className="inline-flex items-center gap-1.5 text-[11px] font-semibold tracking-[0.18em] uppercase text-[#F29A4A] mb-1">
                      <Radio className="w-3.5 h-3.5" /> Smart Reader &amp; Vision
                    </p>
                    <h2 className="text-xl sm:text-3xl font-bold tracking-tight text-[#F4F5F6]">
                      {insightTitle}
                    </h2>
                  </div>

                  {mode === 'text' && (
                    <label className="self-start inline-flex items-center gap-2 px-3 py-2 rounded-xl bg-[#18232D] border border-white/10 text-xs text-[#F4F5F6] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={enhanceOcr}
                        onChange={(e) => setEnhanceOcr(e.target.checked)}
                        className="accent-[#F29A4A]"
                      />
                      Enhance Low-Light / Tilted Document
                    </label>
                  )}
                </div>

                <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2">
                  {([
                    ['objects', 'Camera', Camera],
                    ['text', 'Read Text', FileText],
                    ['scene', 'Scene', Eye],
                    ['search', 'Find Anything', Search],
                  ] as const).map(([m, label, Icon]) => (
                    <button
                      key={m}
                      onClick={() => {
                        setMode(m);
                        if ((m === 'objects' || m === 'search') && !cameraOn) {
                          void startCamera();
                        }
                      }}
                      className={`min-h-[44px] inline-flex items-center justify-center sm:justify-start gap-2 px-3.5 py-2.5 rounded-xl text-xs sm:text-sm font-medium transition-all ${
                        mode === m
                          ? 'bg-[#F29A4A] text-[#101820] font-semibold'
                          : 'bg-[#18232D] border border-white/[0.08] text-[#AAB6BF] hover:text-[#F4F5F6]'
                      }`}
                    >
                      <Icon className="w-4 h-4 shrink-0" />
                      {label}
                    </button>
                  ))}
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_360px] gap-4 items-start">
                  <section className="space-y-3 min-w-0">
                    <div className="relative rounded-2xl overflow-hidden border border-white/[0.08] bg-[#101820] aspect-[3/4] sm:aspect-video landscape:aspect-video min-h-[280px] shadow-2xl">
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
                        ref={canvasRef}
                        className="absolute inset-0 w-full h-full object-contain pointer-events-none"
                      />

                      <div className="absolute top-3 left-3 flex items-center gap-2">
                        <span className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#101820]/85 border border-white/10 text-[11px] font-semibold uppercase text-[#F4F5F6] backdrop-blur">
                          <span className={`w-2 h-2 rounded-full ${cameraOn ? 'bg-emerald-400 animate-pulse' : 'bg-rose-400'}`} />
                          {cameraOn ? `Live · ${fps} fps` : 'Sample view'}
                        </span>
                      </div>

                      <div className="absolute top-3 right-3 flex items-center gap-1.5">
                        {cameraOn ? (
                          <>
                            {torchSupported && (
                              <button
                                onClick={() => void toggleTorch()}
                                className={`min-h-[38px] inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-xs font-medium ${
                                  torchOn ? 'bg-[#F29A4A]/20 border-[#F29A4A] text-[#F29A4A]' : 'bg-[#101820]/85 border-white/15 text-[#F4F5F6]'
                                }`}
                                aria-label="Toggle flashlight"
                              >
                                <Flashlight className="w-3.5 h-3.5" />
                              </button>
                            )}
                            <button
                              onClick={flipCamera}
                              className="min-h-[38px] inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#101820]/85 border border-white/15 text-xs font-medium"
                            >
                              <SwitchCamera className="w-3.5 h-3.5" /> {facingMode === 'environment' ? 'Rear' : 'Front'}
                            </button>
                            <button
                              onClick={stopCamera}
                              className="min-h-[38px] inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#101820]/85 border border-white/10 hover:border-rose-400/60 text-xs font-medium"
                            >
                              <Square className="w-3.5 h-3.5" /> Stop
                            </button>
                          </>
                        ) : (
                          <button
                            onClick={() => void startCamera()}
                            className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#101820]/85 border border-white/15 text-xs font-medium"
                          >
                            <Camera className="w-3.5 h-3.5 text-[#F29A4A]" /> Start Camera
                          </button>
                        )}
                      </div>

                      {!cameraOn && sampleTriggered && sampleScene === 'street' && (
                        <>
                          <div className="absolute top-[22%] left-1/2 -translate-x-1/2 px-3 py-1 rounded-full bg-[#101820]/90 border border-[#F29A4A]/80 text-xs font-medium whitespace-nowrap">
                            <span className="text-[#F29A4A] font-bold mr-1">98%</span> Pedestrian crossing
                          </div>
                          <div className="absolute top-[44%] left-[6%] px-3 py-1 rounded-full bg-[#101820]/90 border border-[#F29A4A]/80 text-xs font-medium whitespace-nowrap">
                            <span className="text-[#F29A4A] font-bold mr-1">95%</span> Park bench
                          </div>
                          <div className="absolute bottom-[30%] right-[6%] px-3 py-1 rounded-full bg-[#101820]/90 border border-rose-400/80 text-xs font-medium whitespace-nowrap">
                            <span className="text-rose-300 font-bold mr-1">91%</span> Curbside step down
                          </div>
                        </>
                      )}

                      {!cameraOn && sampleTriggered && sampleScene === 'document' && (
                        <div className="absolute inset-0 flex items-center justify-center px-5 pointer-events-none">
                          <div className="max-w-md rounded-xl border border-[#A5B4FC]/40 bg-[#101820]/90 p-4 text-center">
                            <p className="text-[11px] font-semibold uppercase tracking-widest text-[#A5B4FC] mb-1.5">
                              Sample Printed Notice
                            </p>
                            <p className="text-xs sm:text-sm text-[#F4F5F6] leading-relaxed">{DOCUMENT_SAMPLE_TEXT}</p>
                          </div>
                        </div>
                      )}

                      {mode === 'search' && searchResult && (
                        <div className="absolute top-14 left-3 px-3 py-1.5 rounded-lg bg-[#A5B4FC] text-[#101820] text-xs font-bold">
                          {searchResult}
                        </div>
                      )}

                      {!cameraOn && (
                        <div className="absolute bottom-3 left-3 max-w-[180px] sm:max-w-[260px] rounded-xl bg-[#101820]/85 border border-white/10 px-3 py-2">
                          <p className="text-[10px] font-semibold uppercase tracking-wider text-[#AAB6BF]">
                            {cameraDenied ? 'Camera unavailable' : 'Camera standby'}
                          </p>
                          <p className="text-xs text-[#F4F5F6] mt-0.5 line-clamp-2">
                            {cameraError || (loadMsg && modelStatus === 'loading' ? loadMsg : 'Start camera or upload photo')}
                          </p>
                        </div>
                      )}

                      <button
                        onClick={
                          !cameraOn && mode === 'objects'
                            ? () => void startCamera()
                            : mode === 'text'
                              ? () => void handleReadText()
                              : handleDescribeScene
                        }
                        disabled={ocrBusy}
                        className="absolute bottom-3 right-3 min-h-[46px] inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#F29A4A] hover:bg-[#f5ad69] disabled:opacity-50 text-[#101820] font-semibold text-xs sm:text-sm shadow-xl"
                      >
                        {ocrBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : mode === 'text' ? <ScanText className="w-4 h-4" /> : <Camera className="w-4 h-4" />}
                        {!cameraOn && mode === 'objects' ? 'Open Camera' : primaryCtaLabel}
                      </button>
                    </div>

                    {/* Photo Capture / Upload Fallback */}
                    <div className="flex flex-wrap gap-2">
                      <label className="min-h-[44px] flex-1 sm:flex-initial inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#18232D] border border-white/10 hover:border-[#A5B4FC]/60 text-xs sm:text-sm font-medium cursor-pointer">
                        <Upload className="w-4 h-4 text-[#A5B4FC]" />
                        {mode === 'text' ? 'Capture / Upload Document Photo' : 'Capture / Upload Photo Fallback'}
                        <input type="file" accept="image/*" capture="environment" onChange={handleFileFallback} className="hidden" />
                      </label>
                    </div>

                    {mode === 'search' && (
                      <div className="flex gap-2">
                        <input
                          value={searchQuery}
                          onChange={(e) => setSearchQuery(e.target.value)}
                          onKeyDown={(e) => e.key === 'Enter' && handleSearch()}
                          placeholder="Find my water bottle, chair, keys..."
                          className="flex-1 min-w-0 px-4 py-3 rounded-xl bg-[#18232D] border border-white/10 focus:border-[#F29A4A] outline-none text-sm"
                        />
                        <button
                          onClick={handleSearch}
                          className="min-h-[44px] px-5 rounded-xl bg-[#F29A4A] text-[#101820] font-semibold text-sm flex items-center gap-2"
                        >
                          <Search className="w-4 h-4" /> Find
                        </button>
                      </div>
                    )}

                    <div className="grid grid-cols-2 gap-3">
                      <button
                        type="button"
                        onClick={runSampleStreet}
                        className={`text-left rounded-2xl border p-3.5 flex items-start justify-between gap-2 ${
                          !cameraOn && sampleTriggered && sampleScene === 'street'
                            ? 'bg-[#18232D] border-[#A5B4FC]'
                            : 'bg-[#18232D] border-white/[0.08]'
                        }`}
                      >
                        <div>
                          <p className="font-semibold text-xs sm:text-sm text-[#F4F5F6]">Street crossing</p>
                          <p className="text-[11px] text-[#AAB6BF] mt-0.5">Sample awareness</p>
                        </div>
                        <Crosshair className="w-4 h-4 text-[#A5B4FC] shrink-0" />
                      </button>

                      <button
                        type="button"
                        onClick={runSampleDocument}
                        className={`text-left rounded-2xl border p-3.5 flex items-start justify-between gap-2 ${
                          !cameraOn && sampleTriggered && sampleScene === 'document'
                            ? 'bg-[#18232D] border-[#A5B4FC]'
                            : 'bg-[#18232D] border-white/[0.08]'
                        }`}
                      >
                        <div>
                          <p className="font-semibold text-xs sm:text-sm text-[#F4F5F6]">Printed document</p>
                          <p className="text-[11px] text-[#AAB6BF] mt-0.5">Sample OCR</p>
                        </div>
                        <FileText className="w-4 h-4 text-[#A5B4FC] shrink-0" />
                      </button>
                    </div>
                  </section>

                  <aside className="space-y-4 min-w-0">
                    {/* Readable Mobile OCR Card */}
                    {ocrText && (
                      <div className="rounded-2xl border border-[#A5B4FC]/40 bg-[#18232D] p-4 space-y-3">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-bold uppercase tracking-wider text-[#A5B4FC]">
                            Extracted Document Text
                          </span>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => void handleCopyOcr()}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#101820] border border-white/10 text-xs text-[#F4F5F6]"
                            >
                              {copiedOcr ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                              {copiedOcr ? 'Copied' : 'Copy'}
                            </button>
                            <button
                              type="button"
                              onClick={() => speak(ocrText)}
                              className="p-1.5 rounded-lg bg-[#101820] border border-white/10 text-[#F29A4A]"
                              aria-label="Read extracted text"
                            >
                              <Volume2 className="w-4 h-4" />
                            </button>
                            <button onClick={() => setOcrText('')} className="p-1.5 text-[#AAB6BF]" aria-label="Clear text">
                              <X className="w-4 h-4" />
                            </button>
                          </div>
                        </div>
                        <p className="text-sm sm:text-base text-[#F4F5F6] leading-relaxed max-h-56 overflow-y-auto">
                          {ocrText}
                        </p>
                      </div>
                    )}

                    <div className="rounded-2xl border border-white/[0.08] bg-[#18232D] p-5 space-y-4">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[#A5B4FC]">
                          Current Insight
                        </span>
                        <span className="text-[10px] font-semibold uppercase px-2.5 py-0.5 rounded-full border border-white/10 text-[#AAB6BF]">
                          {cameraOn ? 'Live' : 'Sample'}
                        </span>
                      </div>
                      <div className="rounded-xl border border-[#F29A4A]/35 bg-[#F29A4A]/[0.08] p-4">
                        {lastResponse ? (
                          <p className="text-sm text-[#F4F5F6] leading-relaxed">{lastResponse}</p>
                        ) : (
                          <>
                            <p className="text-xs font-semibold text-[#F29A4A] flex items-center gap-1.5 mb-1">
                              <Sparkles className="w-3.5 h-3.5" /> Context-aware narration
                            </p>
                            <p className="text-xs text-[#AAB6BF]">
                              Point your camera or capture a photo to hear what is around you.
                            </p>
                          </>
                        )}
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        <button
                          onClick={mode === 'text' ? () => void handleReadText() : handleDescribeScene}
                          className="min-h-[42px] py-2 px-3 rounded-xl border border-[#F29A4A]/40 bg-[#F29A4A]/15 text-[#F29A4A] text-xs font-semibold flex items-center justify-center gap-1.5"
                        >
                          <AudioLines className="w-4 h-4" />
                          {mode === 'text' ? 'Read Aloud' : 'Narrate'}
                        </button>
                        <button
                          onClick={handlePlayPause}
                          className="min-h-[42px] py-2 px-3 rounded-xl bg-[#101820] border border-white/10 text-[#F4F5F6] text-xs font-semibold flex items-center justify-center gap-1.5"
                        >
                          {isSpeakingNow ? <Pause className="w-4 h-4 text-[#F29A4A]" /> : <Play className="w-4 h-4 text-[#F29A4A]" />}
                          {isSpeakingNow ? 'Pause' : 'Replay'}
                        </button>
                      </div>

                      <div className="flex items-center justify-between gap-2 text-xs pt-1">
                        <button onClick={stopSpeech} className="inline-flex items-center gap-1 px-3 py-2 rounded-lg bg-[#101820] border border-white/10 text-[#AAB6BF]">
                          <VolumeX className="w-3.5 h-3.5" /> Stop Speech
                        </button>
                        <button onClick={handleRepeat} className="inline-flex items-center gap-1 px-3 py-2 rounded-lg bg-[#101820] border border-white/10 text-[#AAB6BF]">
                          <Repeat className="w-3.5 h-3.5" /> Repeat
                        </button>
                        <button onClick={cycleRate} className="inline-flex items-center gap-1 px-3 py-2 rounded-lg bg-[#101820] border border-white/10 text-[#F29A4A] font-mono">
                          <Gauge className="w-3.5 h-3.5" /> {rate.toFixed(1)}x
                        </button>
                      </div>

                      {activeList.length > 0 && (
                        <div className="space-y-2">
                          {activeList.slice(0, 6).map((o, i) => (
                            <div
                              key={`${o.class}-${i}`}
                              className="rounded-xl border border-white/[0.06] bg-[#101820] px-3.5 py-2.5 flex items-center justify-between gap-3"
                            >
                              <div className="flex items-center gap-3 min-w-0">
                                <Box className="w-4 h-4 text-[#F29A4A] shrink-0" />
                                <div className="min-w-0">
                                  <p className="text-sm font-semibold text-[#F4F5F6] truncate capitalize">{o.class}</p>
                                  <p className="text-xs text-[#AAB6BF] truncate">
                                    {o.position}
                                    {o.distance ? ` · ${o.distance}` : ''}
                                  </p>
                                </div>
                              </div>
                              <span className="text-xs font-bold font-mono text-emerald-400">
                                {Math.round(o.score * 100)}%
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="rounded-2xl border border-rose-500/35 bg-rose-950/30 p-4 text-xs text-rose-200/90 leading-relaxed flex items-start gap-2.5">
                      <ShieldAlert className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                      <span>
                        Experimental assistive preview — not a replacement for a white cane, guide dog, or mobility training.
                      </span>
                    </div>
                  </aside>
                </div>
              </div>
            )}
          </main>
        </div>
      </div>

      {/* Mobile Bottom Navigation Bar (< 1024px, auto-hidden when keyboard is open) */}
      {!keyboardOpen && (
        <nav
          aria-label="Mobile bottom navigation"
          className="lg:hidden fixed bottom-0 inset-x-0 z-30 border-t border-white/10 bg-[#101820]/95 backdrop-blur pb-[env(safe-area-inset-bottom)]"
        >
          <div className="grid grid-cols-5 px-1 py-1.5">
            <MobileNavTab
              active={section === 'home'}
              icon={Home}
              label="Home"
              onClick={() => navigateTo('home')}
            />
            <MobileNavTab
              active={section === 'companion'}
              icon={Radio}
              label="Companion"
              onClick={() => navigateTo('companion')}
            />
            <MobileNavTab
              active={section === 'find'}
              icon={Search}
              label="Find"
              onClick={() => navigateTo('find')}
            />
            <MobileNavTab
              active={section === 'reader' && mode === 'text'}
              icon={ScanText}
              label="Read"
              onClick={() => openReaderWithMode('text')}
            />
            <MobileNavTab
              active={moreOpen || isMoreActive}
              icon={MoreHorizontal}
              label="More"
              onClick={() => setMoreOpen((v) => !v)}
            />
          </div>
        </nav>
      )}

      {/* Mobile "More" Bottom Sheet */}
      {moreOpen && (
        <div className="lg:hidden fixed inset-0 z-40 flex flex-col justify-end">
          <div
            onClick={() => setMoreOpen(false)}
            className="absolute inset-0 bg-black/70 backdrop-blur-sm"
          />
          <div className="relative rounded-t-3xl border-t border-white/15 bg-[#18232D] p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] max-h-[82dvh] overflow-y-auto space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="font-bold text-base text-[#F4F5F6]">More Tools &amp; Modules</h3>
                <p className="text-xs text-[#AAB6BF]">NaviVision AI — Your World. Understood.</p>
              </div>
              <button
                type="button"
                onClick={() => setMoreOpen(false)}
                aria-label="Close more tools"
                className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl bg-[#101820] text-[#AAB6BF]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {canPromptInstall && (
              <button
                type="button"
                onClick={() => void promptInstall()}
                className="w-full py-3 px-4 rounded-xl bg-[#A5B4FC] text-[#101820] font-semibold text-sm flex items-center justify-center gap-2"
              >
                <Download className="w-4 h-4" /> Install NaviVision AI App
              </button>
            )}

            <div className="grid grid-cols-1 xs:grid-cols-2 gap-2.5">
              {MORE_SHEET_ITEMS.map((item) => {
                const Icon = item.icon;
                const active = section === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => navigateTo(item.id)}
                    className={`min-h-[56px] text-left rounded-2xl border p-3.5 flex items-center gap-3 transition-colors ${
                      active
                        ? 'border-[#F29A4A] bg-[#F29A4A]/15 text-[#F4F5F6]'
                        : 'border-white/[0.08] bg-[#101820] text-[#F4F5F6]'
                    }`}
                  >
                    <div className="w-10 h-10 rounded-xl bg-[#18232D] text-[#F29A4A] flex items-center justify-center shrink-0">
                      <Icon className="w-5 h-5" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm font-semibold truncate">{item.label}</p>
                      <p className="text-[11px] text-[#AAB6BF] truncate">{item.sub}</p>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Lazy Modals */}
      <Suspense fallback={null}>
        {showImageLab && (
          <ImageLab video={videoRef.current} onClose={() => setShowImageLab(false)} />
        )}
        {showAnalytics && (
          <Analytics onClose={() => setShowAnalytics(false)} />
        )}
      </Suspense>

      {/* History Drawer */}
      {showHistory && (
        <div className="fixed inset-y-0 right-0 w-full max-w-sm bg-[#18232D] border-l border-white/10 z-40 flex flex-col shadow-2xl">
          <div className="flex items-center justify-between px-5 py-4 border-b border-white/10">
            <h2 className="font-semibold">Response History</h2>
            <div className="flex items-center gap-1">
              <button onClick={clearHistory} className="p-2 rounded-lg hover:bg-white/5 hover:text-rose-400" aria-label="Clear history">
                <Trash2 className="w-4 h-4" />
              </button>
              <button onClick={() => setShowHistory(false)} className="p-2 rounded-lg hover:bg-white/5" aria-label="Close">
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
          <div className="flex-1 overflow-y-auto p-4 space-y-2">
            {history.length === 0 ? (
              <p className="text-sm text-[#AAB6BF] p-2">No responses yet.</p>
            ) : (
              history.map((h) => (
                <div key={h.id} className="rounded-xl border border-white/[0.08] bg-[#101820] p-3">
                  <div className="flex items-center justify-between mb-1">
                    <span className="text-[11px] uppercase tracking-wide text-[#F29A4A] font-semibold">{h.kind}</span>
                    <span className="text-[11px] text-[#AAB6BF]">{new Date(h.created_at).toLocaleTimeString()}</span>
                  </div>
                  <p className="text-sm text-[#F4F5F6] leading-relaxed">{h.content}</p>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function MobileNavTab({
  active,
  icon: Icon,
  label,
  onClick,
}: {
  active: boolean;
  icon: typeof Home;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`min-h-[52px] flex flex-col items-center justify-center gap-1 rounded-xl transition-colors ${
        active ? 'text-[#F29A4A]' : 'text-[#AAB6BF] hover:text-[#F4F5F6]'
      }`}
    >
      <div className={`px-3 py-1 rounded-full ${active ? 'bg-[#F29A4A]/15' : ''}`}>
        <Icon className="w-5 h-5" />
      </div>
      <span className="text-[11px] font-medium leading-none">{label}</span>
    </button>
  );
}

function SettingToggle({
  label,
  enabled,
  onToggle,
}: {
  label: string;
  enabled: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onToggle}
      className={`min-h-[46px] px-3.5 py-2.5 rounded-xl border text-left flex items-center justify-between transition-colors ${
        enabled
          ? 'border-[#F29A4A]/45 bg-[#F29A4A]/15 text-[#F4F5F6]'
          : 'border-white/10 bg-[#101820] text-[#AAB6BF]'
      }`}
    >
      <span className="font-medium text-xs">{label}</span>
      <span className="text-[11px] font-mono uppercase text-[#F29A4A]">{enabled ? 'ON' : 'OFF'}</span>
    </button>
  );
}
