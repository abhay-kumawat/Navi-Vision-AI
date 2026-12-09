import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  CameraOff,
  FileText,
  Flashlight,
  Mic,
  MicOff,
  Pause,
  Play,
  Radio,
  Repeat,
  Save,
  Send,
  ShieldCheck,
  Sparkles,
  Square,
  SwitchCamera,
  Upload,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { CompanionMode, LiveTrackedObject, NavSection } from '../types';
import { apiFetch, getWsUrl } from '../lib/api';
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
import { isSpeechRecognitionSupported, listenOnce, speak, stopSpeech, unlockSpeech } from '../lib/speech';

interface CompanionWsMsg {
  type: 'status' | 'companion_update' | 'answer' | 'error';
  detections?: LiveTrackedObject[];
  scene_summary?: string;
  announcement?: string | null;
  priority?: string;
  ocr_text?: string;
  processing_fps?: number;
  inference_ms?: number;
  question?: string;
  answer?: string;
  message?: string;
}

export default function CompanionView({
  externalQuestion,
  onClearExternalQuestion,
  onNavigate,
  memoryEnabled = true,
}: {
  externalQuestion?: string | null;
  onClearExternalQuestion?: () => void;
  onNavigate?: (section: NavSection) => void;
  memoryEnabled?: boolean;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const captureCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const timerRef = useRef<number | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const reconnectAttemptRef = useRef(0);
  const inFlightRef = useRef(false);
  const cameraOnRef = useRef(false);
  const stopListenRef = useRef<(() => void) | null>(null);

  const [cameraOn, setCameraOn] = useState(false);
  const [paused, setPaused] = useState(false);
  const [facing, setFacing] = useState<'environment' | 'user'>('environment');
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [companionMode, setCompanionMode] = useState<CompanionMode>('continuous');
  const [cooldownSec, setCooldownSec] = useState(4);
  const [fpsTarget, setFpsTarget] = useState(4);
  const [voiceEnabled, setVoiceEnabled] = useState(true);
  const [checkSignboard, setCheckSignboard] = useState(true);

  const [sceneSummary, setSceneSummary] = useState('Start the camera to begin proactive environmental narration.');
  const [lastAnnouncement, setLastAnnouncement] = useState('');
  const [ocrText, setOcrText] = useState('');
  const [detections, setDetections] = useState<LiveTrackedObject[]>([]);
  const [procFps, setProcFps] = useState(0);
  const [infMs, setInfMs] = useState<number | null>(null);

  const [question, setQuestion] = useState('');
  const [qaHistory, setQaHistory] = useState<Array<{ q: string; a: string }>>([]);
  const [listening, setListening] = useState(false);
  const [memorySavedMsg, setMemorySavedMsg] = useState<string | null>(null);

  const voiceRef = useRef(voiceEnabled);
  useEffect(() => { voiceRef.current = voiceEnabled; }, [voiceEnabled]);

  const stopAll = useCallback(() => {
    cameraOnRef.current = false;
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (reconnectTimerRef.current !== null) {
      window.clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    inFlightRef.current = false;
    wsRef.current?.close();
    wsRef.current = null;
    stopCameraStream(streamRef.current, videoRef.current);
    streamRef.current = null;
    stopListenRef.current?.();
    stopSpeech();
    setCameraOn(false);
    setPaused(false);
    setTorchSupported(false);
    setTorchOn(false);
  }, []);

  useEffect(() => {
    const videoEl = videoRef.current;
    const detach = attachCameraBackgroundRelease(stopAll);
    return () => {
      detach();
      cameraOnRef.current = false;
      if (timerRef.current !== null) window.clearInterval(timerRef.current);
      if (reconnectTimerRef.current !== null) window.clearTimeout(reconnectTimerRef.current);
      wsRef.current?.close();
      stopCameraStream(streamRef.current, videoEl);
      streamRef.current = null;
      stopListenRef.current?.();
      stopSpeech();
    };
  }, [stopAll]);

  useEffect(() => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(
        JSON.stringify({
          type: 'config',
          mode: companionMode,
          cooldown_sec: cooldownSec,
          check_signboard: checkSignboard,
        })
      );
    }
  }, [companionMode, cooldownSec, checkSignboard]);

  const connectWs = useCallback(() => {
    wsRef.current?.close();
    if (reconnectTimerRef.current !== null) {
      window.clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }

    const ws = new WebSocket(getWsUrl('/ws/live-companion'));
    wsRef.current = ws;

    ws.onopen = () => {
      reconnectAttemptRef.current = 0;
      setErrorMsg(null);
      ws.send(
        JSON.stringify({
          type: 'config',
          mode: companionMode,
          cooldown_sec: cooldownSec,
          check_signboard: checkSignboard,
          reset_tracker: true,
        })
      );
    };

    ws.onmessage = (ev) => {
      inFlightRef.current = false;
      try {
        const msg = JSON.parse(ev.data as string) as CompanionWsMsg;
        if (msg.type === 'error') {
          setErrorMsg(msg.message ?? 'Companion backend error.');
          return;
        }
        if (msg.type === 'companion_update') {
          if (msg.detections) setDetections(msg.detections);
          if (msg.scene_summary) setSceneSummary(msg.scene_summary);
          if (msg.ocr_text !== undefined) setOcrText(msg.ocr_text);
          if (typeof msg.processing_fps === 'number') setProcFps(msg.processing_fps);
          if (typeof msg.inference_ms === 'number') setInfMs(msg.inference_ms);
          if (msg.announcement) {
            setLastAnnouncement(msg.announcement);
            if (voiceRef.current) speak(msg.announcement);
          }
        } else if (msg.type === 'answer' && msg.answer) {
          setLastAnnouncement(msg.answer);
          if (voiceRef.current) speak(msg.answer);
          setQaHistory((prev) => [{ q: msg.question || 'Voice question', a: msg.answer! }, ...prev.slice(0, 9)]);
        }
      } catch {
        // ignore
      }
    };

    ws.onerror = () => {
      inFlightRef.current = false;
      setErrorMsg('Connection interrupted. Attempting to reconnect...');
    };

    ws.onclose = () => {
      inFlightRef.current = false;
      if (cameraOnRef.current && navigator.onLine) {
        const delay = Math.min(8000, 1000 * 2 ** reconnectAttemptRef.current);
        reconnectAttemptRef.current += 1;
        reconnectTimerRef.current = window.setTimeout(() => {
          if (cameraOnRef.current) connectWs();
        }, delay);
      }
    };
  }, [checkSignboard, companionMode, cooldownSec]);

  useEffect(() => {
    if (!cameraOn || paused) {
      if (timerRef.current !== null) {
        window.clearInterval(timerRef.current);
        timerRef.current = null;
      }
      return;
    }

    const intervalMs = Math.max(150, Math.round(1000 / fpsTarget));
    timerRef.current = window.setInterval(() => {
      const ws = wsRef.current;
      const video = videoRef.current;
      if (!ws || ws.readyState !== WebSocket.OPEN || !video || inFlightRef.current) return;
      inFlightRef.current = true;
      void captureVideoJpegBlob(video, getOffscreenCanvas(captureCanvasRef), 640, 0.72).then((blob) => {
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
  }, [cameraOn, fpsTarget, paused]);

  const startCompanion = async (overrideFacing?: 'environment' | 'user') => {
    unlockSpeech();
    setErrorMsg(null);
    const targetFacing = overrideFacing ?? facing;
    try {
      stopCameraStream(streamRef.current, videoRef.current);
      const stream = await openCameraStream(targetFacing, () => {
        setErrorMsg('Camera was disconnected.');
        stopAll();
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
      connectWs();
      if (voiceEnabled) speak('Live AI Companion started.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not open camera.');
    }
  };

  const toggleTorch = async () => {
    const next = !torchOn;
    const ok = await setTorchEnabled(streamRef.current, next);
    if (ok) setTorchOn(next);
  };

  const analyzeUploadedPhoto = async (blob: Blob) => {
    unlockSpeech();
    setErrorMsg(null);
    try {
      const form = new FormData();
      form.append('file', blob, 'companion.jpg');
      form.append('session_id', 'companion');
      form.append('mode', companionMode);
      form.append('check_text', String(checkSignboard));
      const res = await apiFetch('/api/companion/analyze', { method: 'POST', body: form });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as {
        scene_summary: string;
        announcement?: string | null;
        detections: LiveTrackedObject[];
        ocr_text?: string;
      };
      setDetections(data.detections ?? []);
      setSceneSummary(data.scene_summary);
      if (data.ocr_text) setOcrText(data.ocr_text);
      const spoken = data.announcement || data.scene_summary;
      setLastAnnouncement(spoken);
      if (voiceRef.current) speak(spoken);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Photo analysis failed.');
    }
  };

  const askQuestion = useCallback(
    async (text: string) => {
      const clean = text.trim();
      if (!clean) return;
      unlockSpeech();
      setQuestion('');

      try {
        const res = await apiFetch('/api/companion/question', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            question: clean,
            session_id: 'companion',
            detections,
            ocr_text: ocrText,
          }),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = (await res.json()) as { answer: string };
        setQaHistory((prev) => [{ q: clean, a: data.answer }, ...prev.slice(0, 9)]);
        setLastAnnouncement(data.answer);
        if (voiceRef.current) speak(data.answer);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Failed to process question.');
      }
    },
    [detections, ocrText]
  );

  useEffect(() => {
    if (externalQuestion) {
      void askQuestion(externalQuestion);
      onClearExternalQuestion?.();
    }
  }, [externalQuestion, askQuestion, onClearExternalQuestion]);

  const toggleVoiceListen = () => {
    unlockSpeech();
    if (listening) {
      stopListenRef.current?.();
      setListening(false);
      return;
    }
    setListening(true);
    stopListenRef.current = listenOnce(
      (transcript) => {
        void askQuestion(transcript);
      },
      (err) => setErrorMsg(err),
      () => setListening(false)
    );
  };

  const readVisibleTextNow = () => {
    unlockSpeech();
    const msg = ocrText
      ? `The visible text reads: ${ocrText}`
      : 'No text detected yet. Hold a sign or page steady in view.';
    setLastAnnouncement(msg);
    if (voiceEnabled) speak(msg);
  };

  const rememberTopObject = async () => {
    if (!memoryEnabled) {
      setMemorySavedMsg('Personal Memory is disabled in Settings.');
      return;
    }
    const target = detections[0];
    if (!target) {
      setMemorySavedMsg('No detected object in frame to remember yet.');
      return;
    }
    const snap =
      videoRef.current && cameraOn
        ? captureVideoDataUrl(videoRef.current, getOffscreenCanvas(captureCanvasRef), 480, 0.7)
        : null;
    try {
      const res = await apiFetch('/api/memory/save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          object: target.class_name,
          position: target.position,
          scene: sceneSummary,
          user_label: 'Live Companion',
          snapshot_b64: snap,
          confidence: target.confidence,
        }),
      });
      if (!res.ok) throw new Error('Save failed');
      const msg = `Remembered ${target.class_name} (${target.position}).`;
      setMemorySavedMsg(msg);
      if (voiceEnabled) speak(msg);
      window.setTimeout(() => setMemorySavedMsg(null), 4000);
    } catch {
      setErrorMsg('Could not save object memory.');
    }
  };

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-white/[0.08] bg-[#18232D] px-4 sm:px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <p className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.18em] text-[#F29A4A]">
            <Radio className="w-3.5 h-3.5" /> Proactive AI Vision Companion
          </p>
          <h3 className="text-xl font-bold text-[#F4F5F6] mt-0.5">Live AI Companion</h3>
          <p className="text-xs sm:text-sm text-[#AAB6BF]">
            Hands-free event narration, signboard prompts, and voice Q&amp;A.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#101820] border border-white/10 text-[#AAB6BF]">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
            {procFps > 0 ? `${procFps.toFixed(1)} FPS · ${infMs ?? 0} ms` : 'Cooldown deduplicated'}
          </span>
          {onNavigate && (
            <button
              type="button"
              onClick={() => onNavigate('memory')}
              className="px-3 py-1.5 rounded-lg bg-[#101820] border border-white/10 hover:border-[#F29A4A]/50 text-[#F29A4A]"
            >
              Find My Things
            </button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_360px] gap-4 items-start">
        <section className="space-y-3 min-w-0">
          <div className="relative rounded-2xl overflow-hidden border border-white/[0.08] bg-[#101820] aspect-[4/3] sm:aspect-video min-h-[260px]">
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              className={`absolute inset-0 w-full h-full object-contain transition-opacity ${
                cameraOn ? 'opacity-100' : 'opacity-0 pointer-events-none'
              }`}
            />

            <div className="absolute top-3 left-3 flex items-center gap-2">
              <span className="inline-flex items-center gap-2 px-3 py-1 rounded-md bg-black/80 border border-white/15 text-[11px] font-mono text-white">
                <span className={`w-2 h-2 rounded-full ${cameraOn ? (paused ? 'bg-amber-400' : 'bg-emerald-400 animate-pulse') : 'bg-slate-500'}`} />
                {cameraOn ? (paused ? 'PAUSED' : 'COMPANION LIVE') : 'STANDBY'}
              </span>
            </div>

            {!cameraOn && (
              <div className="absolute inset-0 flex flex-col items-center justify-center text-center px-5 bg-[#101820]/90">
                <CameraOff className="w-10 h-10 text-[#F29A4A] mb-3" />
                <p className="text-xs sm:text-sm text-[#AAB6BF] max-w-md">
                  {errorMsg || 'Tap Start Companion to stream rear camera frames for proactive narration.'}
                </p>
                <div className="mt-4 flex flex-wrap justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => void startCompanion()}
                    className="min-h-[44px] inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#F29A4A] hover:bg-[#f5ad69] text-[#101820] font-semibold text-sm"
                  >
                    <Camera className="w-4 h-4" /> Start Companion
                  </button>
                  <label className="min-h-[44px] inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#18232D] border border-white/15 text-xs sm:text-sm cursor-pointer">
                    <Upload className="w-4 h-4 text-[#A5B4FC]" /> Photo Fallback
                    <input
                      type="file"
                      accept="image/*"
                      capture="environment"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) void analyzeUploadedPhoto(f);
                      }}
                      className="hidden"
                    />
                  </label>
                </div>
              </div>
            )}
          </div>

          <div className="rounded-2xl border border-white/[0.08] bg-[#18232D] p-3.5 sm:p-4 space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              {!cameraOn ? (
                <button
                  type="button"
                  onClick={() => void startCompanion()}
                  className="min-h-[42px] inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#F29A4A] text-[#101820] font-semibold text-xs sm:text-sm"
                >
                  <Camera className="w-4 h-4" /> Start Companion
                </button>
              ) : (
                <button
                  type="button"
                  onClick={stopAll}
                  className="min-h-[42px] inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-rose-600 text-white font-semibold text-xs sm:text-sm"
                >
                  <Square className="w-4 h-4" /> Stop Camera
                </button>
              )}

              <button
                type="button"
                disabled={!cameraOn}
                onClick={() => setPaused((p) => !p)}
                className="min-h-[42px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#101820] border border-white/10 disabled:opacity-40 text-xs sm:text-sm"
              >
                {paused ? <Play className="w-4 h-4 text-emerald-400" /> : <Pause className="w-4 h-4 text-amber-400" />}
                {paused ? 'Resume' : 'Pause'}
              </button>

              <button
                type="button"
                onClick={() => {
                  const next = facing === 'environment' ? 'user' : 'environment';
                  setFacing(next);
                  if (cameraOn) void startCompanion(next);
                }}
                className="min-h-[42px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#101820] border border-white/10 text-xs sm:text-sm"
              >
                <SwitchCamera className="w-4 h-4" /> {facing === 'environment' ? 'Rear' : 'Front'}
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
                onClick={readVisibleTextNow}
                className="min-h-[42px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#101820] border border-white/10 text-xs sm:text-sm"
              >
                <FileText className="w-4 h-4 text-[#A5B4FC]" /> Read Signboard
              </button>

              <button
                type="button"
                disabled={!detections.length}
                onClick={() => void rememberTopObject()}
                className="min-h-[42px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#101820] border border-[#F29A4A]/35 text-[#F29A4A] disabled:opacity-40 text-xs sm:text-sm"
              >
                <Save className="w-4 h-4" /> Remember
              </button>
            </div>

            {memorySavedMsg && (
              <p className="text-xs text-emerald-300 bg-emerald-500/10 border border-emerald-500/30 rounded-lg px-3 py-2">
                {memorySavedMsg}
              </p>
            )}

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-2 border-t border-white/[0.07] text-xs">
              <label className="space-y-1 min-w-0">
                <span className="text-[#AAB6BF] block">Mode</span>
                <select
                  value={companionMode}
                  onChange={(e) => setCompanionMode(e.target.value as CompanionMode)}
                  className="w-full min-w-0 px-2.5 py-2 rounded-lg bg-[#101820] border border-white/10 text-[#F4F5F6]"
                >
                  <option value="continuous">Continuous</option>
                  <option value="important">Important Only</option>
                  <option value="new">New Only</option>
                  <option value="quiet">Quiet Mode</option>
                </select>
              </label>

              <label className="space-y-1 min-w-0">
                <span className="text-[#AAB6BF] block">Cooldown</span>
                <select
                  value={cooldownSec}
                  onChange={(e) => setCooldownSec(Number(e.target.value))}
                  className="w-full min-w-0 px-2.5 py-2 rounded-lg bg-[#101820] border border-white/10 text-[#F4F5F6]"
                >
                  <option value={2}>2s</option>
                  <option value={4}>4s</option>
                  <option value={6}>6s</option>
                  <option value={10}>10s</option>
                </select>
              </label>

              <label className="space-y-1 min-w-0">
                <span className="text-[#AAB6BF] block">Rate</span>
                <select
                  value={fpsTarget}
                  onChange={(e) => setFpsTarget(Number(e.target.value))}
                  className="w-full min-w-0 px-2.5 py-2 rounded-lg bg-[#101820] border border-white/10 text-[#F4F5F6]"
                >
                  <option value={2}>2 FPS (Battery)</option>
                  <option value={4}>4 FPS (Default)</option>
                  <option value={8}>8 FPS (Fast)</option>
                </select>
              </label>

              <div className="space-y-1 min-w-0">
                <span className="text-[#AAB6BF] block">Voice &amp; OCR</span>
                <div className="flex gap-1.5 min-w-0">
                  <button
                    type="button"
                    onClick={() => setVoiceEnabled((v) => !v)}
                    className={`flex-1 py-2 px-2 rounded-lg border flex items-center justify-center gap-1 ${
                      voiceEnabled
                        ? 'border-[#F29A4A]/40 bg-[#F29A4A]/15 text-[#F29A4A]'
                        : 'border-white/10 bg-[#101820] text-[#AAB6BF]'
                    }`}
                  >
                    {voiceEnabled ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
                  </button>
                  <button
                    type="button"
                    onClick={() => setCheckSignboard((v) => !v)}
                    className={`px-2.5 py-2 rounded-lg border ${
                      checkSignboard
                        ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-200'
                        : 'border-white/10 bg-[#101820] text-[#AAB6BF]'
                    }`}
                  >
                    OCR
                  </button>
                </div>
              </div>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void askQuestion(question);
              }}
              className="flex gap-2 pt-2 border-t border-white/[0.07]"
            >
              <input
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                placeholder="Ask: What is in front of me?"
                className="flex-1 min-w-0 px-3.5 py-2.5 rounded-xl bg-[#101820] border border-white/10 focus:border-[#F29A4A] outline-none text-sm text-[#F4F5F6]"
              />
              {isSpeechRecognitionSupported() && (
                <button
                  type="button"
                  onClick={toggleVoiceListen}
                  aria-label="Speak question"
                  className={`min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl border ${
                    listening ? 'bg-rose-600 border-rose-500 text-white' : 'bg-[#101820] border-white/10 text-[#F29A4A]'
                  }`}
                >
                  {listening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
                </button>
              )}
              <button
                type="submit"
                className="min-h-[44px] px-4 rounded-xl bg-[#F29A4A] text-[#101820] font-semibold text-sm inline-flex items-center gap-1.5"
              >
                <Send className="w-4 h-4" />
              </button>
            </form>
          </div>
        </section>

        <aside className="space-y-4 min-w-0">
          <div className="rounded-2xl border border-white/[0.08] bg-[#18232D] p-5 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold uppercase tracking-[0.16em] text-[#F29A4A]">
                Scene Understanding
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    unlockSpeech();
                    speak(lastAnnouncement || sceneSummary);
                  }}
                  className="p-2 rounded-lg bg-[#101820] border border-white/10 text-[#F4F5F6]"
                  aria-label="Repeat last announcement"
                >
                  <Repeat className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={stopSpeech}
                  className="p-2 rounded-lg bg-[#101820] border border-white/10 text-[#AAB6BF] hover:text-rose-300"
                  aria-label="Stop speech"
                >
                  <VolumeX className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            <div className="rounded-xl border border-[#F29A4A]/35 bg-[#F29A4A]/[0.08] p-3.5">
              <p className="text-xs font-semibold text-[#F29A4A] flex items-center gap-1.5 mb-1">
                <Sparkles className="w-3.5 h-3.5" /> Current Narration
              </p>
              <p className="text-sm text-[#F4F5F6] leading-relaxed">{sceneSummary}</p>
            </div>

            {lastAnnouncement && (
              <p className="text-xs text-[#AAB6BF]">
                Last spoken: <span className="text-[#F4F5F6]">{lastAnnouncement}</span>
              </p>
            )}

            {ocrText && (
              <div className="rounded-xl border border-white/10 bg-[#101820] p-3">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-[#A5B4FC] mb-1">
                  Visible Signboard / Text
                </p>
                <p className="text-xs text-[#F4F5F6] leading-relaxed">{ocrText}</p>
              </div>
            )}
          </div>

          <div className="rounded-2xl border border-white/[0.08] bg-[#18232D] p-5 space-y-3">
            <h4 className="text-xs font-bold uppercase tracking-[0.16em] text-[#F29A4A]">
              Companion Q&amp;A
            </h4>
            {qaHistory.length === 0 ? (
              <p className="text-xs text-[#AAB6BF]">
                Ask &ldquo;What is in front of me?&rdquo; or &ldquo;Where did I leave my bottle?&rdquo;
              </p>
            ) : (
              <ul className="space-y-2 max-h-60 overflow-y-auto">
                {qaHistory.map((item, idx) => (
                  <li key={idx} className="rounded-xl bg-[#101820] border border-white/[0.06] p-3 text-xs space-y-1">
                    <p className="text-[#F29A4A] font-medium">You: {item.q}</p>
                    <p className="text-[#F4F5F6] leading-relaxed">{item.a}</p>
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
