import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  CameraOff,
  ShieldAlert,
  Square,
  Vibrate,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import { attachCameraBackgroundRelease, captureVideoJpegBlob, openCameraStream, stopCameraStream } from '../lib/camera';
import { describeHapticPattern, isVibrationSupported, stopHaptic, triggerHaptic, type HapticPatternName } from '../lib/haptics';
import { speak, stopSpeech, unlockSpeech } from '../lib/speech';

interface AwarenessAlert {
  track_id: number;
  class_name: string;
  confidence: number;
  zone: 'left' | 'center' | 'right';
  proximity: 'close' | 'medium' | 'far';
  area_ratio: number;
  priority: 'high' | 'medium' | 'low';
}

interface AwarenessResult {
  zones: { left: AwarenessAlert[]; center: AwarenessAlert[]; right: AwarenessAlert[] };
  alerts: AwarenessAlert[];
  top_alert: AwarenessAlert | null;
  spoken_alert: string | null;
  haptic_pattern: HapticPatternName;
  depth_model: string;
  disclaimer: string;
  inference_ms: number;
}

export default function AwarenessView() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(document.createElement('canvas'));
  const streamRef = useRef<MediaStream | null>(null);
  const timerRef = useRef<number | null>(null);
  const inFlightRef = useRef(false);
  const lastAlertAtRef = useRef(0);

  const [cameraOn, setCameraOn] = useState(false);
  const [sensitivity, setSensitivity] = useState<'low' | 'medium' | 'high'>('medium');
  const [cooldownSec, setCooldownSec] = useState(3);
  const [voiceAlerts, setVoiceAlerts] = useState(true);
  const [hapticAlerts, setHapticAlerts] = useState(true);
  const [quietMode, setQuietMode] = useState(false);
  const [result, setResult] = useState<AwarenessResult | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [lastHapticNote, setLastHapticNote] = useState('');

  const vibSupported = isVibrationSupported();

  const stopAll = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    inFlightRef.current = false;
    stopCameraStream(streamRef.current, videoRef.current);
    streamRef.current = null;
    stopHaptic();
    stopSpeech();
    setCameraOn(false);
  }, []);

  useEffect(() => {
    const detach = attachCameraBackgroundRelease(stopAll);
    return () => {
      detach();
      stopAll();
    };
  }, [stopAll]);

  const analyzeOnce = useCallback(async () => {
    const video = videoRef.current;
    if (!video || inFlightRef.current) return;
    inFlightRef.current = true;
    try {
      const blob = await captureVideoJpegBlob(video, canvasRef.current, 640, 0.72);
      if (!blob) return;
      const form = new FormData();
      form.append('file', blob, 'awareness.jpg');
      form.append('sensitivity', sensitivity);
      form.append('conf', '0.32');

      const res = await apiFetch('/api/awareness/analyze', { method: 'POST', body: form });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as AwarenessResult;
      setResult(data);
      setErrorMsg(null);

      const now = Date.now();
      if (!quietMode && data.top_alert && now - lastAlertAtRef.current >= cooldownSec * 1000) {
        lastAlertAtRef.current = now;
        const pattern: HapticPatternName =
          data.top_alert.priority === 'high' ? 'high_alert' : data.haptic_pattern;
        if (hapticAlerts && pattern !== 'none') {
          const fired = triggerHaptic(pattern);
          setLastHapticNote(
            fired
              ? `Triggered: ${describeHapticPattern(pattern)}`
              : `Pattern selected (${describeHapticPattern(pattern)}) — Vibration API unsupported on this device`
          );
        }
        if (voiceAlerts && data.spoken_alert) {
          speak(data.spoken_alert);
        }
      }
    } catch {
      setErrorMsg('Awareness analysis failed. Check FastAPI backend connection.');
    } finally {
      inFlightRef.current = false;
    }
  }, [cooldownSec, hapticAlerts, quietMode, sensitivity, voiceAlerts]);

  useEffect(() => {
    if (!cameraOn) return;
    timerRef.current = window.setInterval(() => {
      void analyzeOnce();
    }, 450);
    return () => {
      if (timerRef.current !== null) {
        window.clearInterval(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [analyzeOnce, cameraOn]);

  const startCamera = async () => {
    unlockSpeech();
    setErrorMsg(null);
    try {
      stopCameraStream(streamRef.current, videoRef.current);
      const stream = await openCameraStream('environment', stopAll);
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => {});
      }
      setCameraOn(true);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Camera error');
    }
  };

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-white/10 bg-[#111622] px-5 py-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-orange-400">
            Directional Audio &amp; Vibration
          </p>
          <h3 className="text-xl font-bold text-white mt-0.5">Smart Awareness</h3>
          <p className="text-xs sm:text-sm text-slate-400">
            Left / Center / Right directional obstacle cues with configurable Vibration API patterns.
          </p>
        </div>

        <span className="text-xs px-3 py-1.5 rounded-lg bg-[#161c28] border border-white/10 text-slate-300">
          Vibration API: <strong className={vibSupported ? 'text-emerald-400' : 'text-amber-300'}>
            {vibSupported ? 'Supported' : 'Unsupported on this browser/device'}
          </strong>
        </span>
      </div>

      <div className="rounded-2xl border border-rose-500/35 bg-rose-950/30 p-4 flex items-start gap-3 text-xs text-rose-200 leading-relaxed">
        <ShieldAlert className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
        <div>
          <strong className="text-rose-100">Experimental Assistive Awareness Limitation:</strong>{' '}
          A normal RGB camera cannot measure exact physical 3D distance. Proximity levels (close / medium / far) are
          approximate image-relative bounding-box estimates only. Not a replacement for a white cane, guide dog, or trained mobility assistance.
        </div>
      </div>

      <div className="grid lg:grid-cols-[1fr_380px] gap-4 items-start">
        <section className="space-y-3">
          <div className="relative rounded-2xl overflow-hidden border border-white/10 bg-[#080b10] aspect-[4/3] sm:aspect-video min-h-[260px]">
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              className={`absolute inset-0 w-full h-full object-contain ${cameraOn ? 'opacity-100' : 'opacity-0 pointer-events-none'}`}
            />

            {/* Directional Zone Overlay Guides */}
            {cameraOn && (
              <div className="absolute inset-0 grid grid-cols-3 pointer-events-none">
                <div className={`border-r border-white/10 flex items-end p-3 ${result?.zones.left.length ? 'bg-orange-500/10' : ''}`}>
                  <span className="text-[11px] font-mono px-2 py-1 rounded bg-black/70 text-slate-200">
                    LEFT ({result?.zones.left.length ?? 0})
                  </span>
                </div>
                <div className={`border-r border-white/10 flex items-end justify-center p-3 ${result?.zones.center.length ? 'bg-rose-500/15' : ''}`}>
                  <span className="text-[11px] font-mono px-2 py-1 rounded bg-black/70 text-slate-200">
                    CENTER ({result?.zones.center.length ?? 0})
                  </span>
                </div>
                <div className={`flex items-end justify-end p-3 ${result?.zones.right.length ? 'bg-orange-500/10' : ''}`}>
                  <span className="text-[11px] font-mono px-2 py-1 rounded bg-black/70 text-slate-200">
                    RIGHT ({result?.zones.right.length ?? 0})
                  </span>
                </div>
              </div>
            )}

            {!cameraOn && (
              <div className="absolute inset-0 flex flex-col items-center justify-center text-center px-6 bg-[#0b0e14]/90">
                <CameraOff className="w-10 h-10 text-orange-400 mb-3" />
                <p className="text-sm text-slate-300 max-w-md">
                  {errorMsg || 'Start Smart Awareness to monitor Left, Center, and Right zones with audio and vibration cues.'}
                </p>
                <button
                  type="button"
                  onClick={() => void startCamera()}
                  className="mt-4 inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-orange-500 hover:bg-orange-400 text-slate-950 font-semibold text-sm"
                >
                  <Camera className="w-4 h-4" /> Start Awareness
                </button>
              </div>
            )}
          </div>

          {/* Controls */}
          <div className="rounded-2xl border border-white/10 bg-[#111622] p-4 space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              {!cameraOn ? (
                <button
                  type="button"
                  onClick={() => void startCamera()}
                  className="px-4 py-2 rounded-xl bg-orange-500 hover:bg-orange-400 text-slate-950 font-semibold text-xs sm:text-sm inline-flex items-center gap-1.5"
                >
                  <Camera className="w-4 h-4" /> Start Awareness
                </button>
              ) : (
                <button
                  type="button"
                  onClick={stopAll}
                  className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-semibold text-xs sm:text-sm inline-flex items-center gap-1.5"
                >
                  <Square className="w-4 h-4" /> Stop
                </button>
              )}

              <button
                type="button"
                onClick={() => setVoiceAlerts((v) => !v)}
                className={`px-3 py-2 rounded-xl border text-xs inline-flex items-center gap-1.5 ${
                  voiceAlerts ? 'border-orange-500/40 bg-orange-500/15 text-orange-200' : 'border-white/10 bg-[#161c28] text-slate-400'
                }`}
              >
                {voiceAlerts ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
                Voice Alerts
              </button>

              <button
                type="button"
                onClick={() => setHapticAlerts((v) => !v)}
                className={`px-3 py-2 rounded-xl border text-xs inline-flex items-center gap-1.5 ${
                  hapticAlerts ? 'border-orange-500/40 bg-orange-500/15 text-orange-200' : 'border-white/10 bg-[#161c28] text-slate-400'
                }`}
              >
                <Vibrate className="w-3.5 h-3.5" /> Haptic Vibration
              </button>

              <button
                type="button"
                onClick={() => setQuietMode((q) => !q)}
                className={`px-3 py-2 rounded-xl border text-xs ${
                  quietMode ? 'border-amber-400/50 bg-amber-400/15 text-amber-200' : 'border-white/10 bg-[#161c28] text-slate-300'
                }`}
              >
                {quietMode ? 'Quiet Mode ON' : 'Quiet Mode OFF'}
              </button>
            </div>

            <div className="grid sm:grid-cols-2 gap-3 pt-2 border-t border-white/[0.07] text-xs">
              <label className="space-y-1">
                <span className="text-slate-400 block">Sensitivity</span>
                <select
                  value={sensitivity}
                  onChange={(e) => setSensitivity(e.target.value as 'low' | 'medium' | 'high')}
                  className="w-full px-3 py-2 rounded-lg bg-[#0b0e14] border border-white/10"
                >
                  <option value="low">Low (Only very close objects)</option>
                  <option value="medium">Medium (Balanced)</option>
                  <option value="high">High (Early alerts)</option>
                </select>
              </label>

              <label className="space-y-1">
                <span className="text-slate-400 block">Alert Cooldown</span>
                <select
                  value={cooldownSec}
                  onChange={(e) => setCooldownSec(Number(e.target.value))}
                  className="w-full px-3 py-2 rounded-lg bg-[#0b0e14] border border-white/10"
                >
                  <option value={2}>2 seconds</option>
                  <option value={3}>3 seconds</option>
                  <option value={5}>5 seconds</option>
                  <option value={8}>8 seconds</option>
                </select>
              </label>
            </div>

            {/* Haptic Pattern Tester */}
            <div className="pt-2 border-t border-white/[0.07] space-y-2">
              <p className="text-xs text-slate-400">Test Vibration Patterns:</p>
              <div className="flex flex-wrap gap-1.5">
                {(['left_pulse', 'center_pulse', 'right_pulse', 'high_alert'] as const).map((pat) => (
                  <button
                    key={pat}
                    type="button"
                    onClick={() => {
                      const ok = triggerHaptic(pat);
                      setLastHapticNote(
                        ok
                          ? `Vibrated: ${describeHapticPattern(pat)}`
                          : `${describeHapticPattern(pat)} — Vibration API unsupported on this browser/hardware`
                      );
                    }}
                    className="px-2.5 py-1.5 rounded-lg bg-[#161c28] border border-white/10 hover:border-orange-500/50 text-xs text-slate-200"
                  >
                    {describeHapticPattern(pat)}
                  </button>
                ))}
              </div>
              {lastHapticNote && <p className="text-[11px] text-orange-300">{lastHapticNote}</p>}
            </div>
          </div>
        </section>

        <aside className="rounded-2xl border border-white/10 bg-[#111622] p-5 space-y-3">
          <h4 className="text-xs font-bold uppercase tracking-[0.16em] text-orange-400">
            Directional Detections
          </h4>
          {result?.spoken_alert && (
            <div className="rounded-xl border border-orange-500/40 bg-orange-500/10 p-3 text-sm text-orange-100 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-orange-400 shrink-0" />
              <span>{result.spoken_alert}</span>
            </div>
          )}

          {!result || result.alerts.length === 0 ? (
            <p className="text-xs text-slate-500 py-4">
              {cameraOn ? 'No close or medium-proximity obstacles detected.' : 'Start awareness to view directional detections.'}
            </p>
          ) : (
            <ul className="space-y-2 max-h-80 overflow-y-auto">
              {result.alerts.map((a) => (
                <li key={`${a.track_id}-${a.zone}`} className="rounded-xl bg-[#161c28] border border-white/[0.08] p-3 text-xs space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-white capitalize">{a.class_name}</span>
                    <span className={`px-2 py-0.5 rounded font-mono uppercase ${
                      a.priority === 'high' ? 'bg-rose-500/20 text-rose-300' : 'bg-orange-500/20 text-orange-300'
                    }`}>
                      {a.zone} · {a.proximity}
                    </span>
                  </div>
                  <p className="text-slate-400">
                    Confidence: {Math.round(a.confidence * 100)}% · Relative frame area: {Math.round(a.area_ratio * 100)}%
                  </p>
                </li>
              ))}
            </ul>
          )}
        </aside>
      </div>
    </div>
  );
}
