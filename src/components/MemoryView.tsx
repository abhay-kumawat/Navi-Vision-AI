import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  BookmarkPlus,
  Camera,
  CameraOff,
  Clock,
  MapPin,
  Mic,
  Search,
  Shield,
  Square,
  Trash2,
  Upload,
  Volume2,
} from 'lucide-react';
import type { ObjectMemoryItem } from '../types';
import { apiFetch } from '../lib/api';
import {
  attachCameraBackgroundRelease,
  captureVideoDataUrl,
  captureVideoJpegBlob,
  openCameraStream,
  stopCameraStream,
} from '../lib/camera';
import { isSpeechRecognitionSupported, listenOnce, speak, unlockSpeech } from '../lib/speech';

export default function MemoryView({
  memoryEnabled,
  onToggleMemoryEnabled,
  initialQuery,
  onClearInitialQuery,
}: {
  memoryEnabled: boolean;
  onToggleMemoryEnabled: (enabled: boolean) => void;
  initialQuery?: string | null;
  onClearInitialQuery?: () => void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(document.createElement('canvas'));
  const streamRef = useRef<MediaStream | null>(null);

  const [cameraOn, setCameraOn] = useState(false);
  const [memories, setMemories] = useState<ObjectMemoryItem[]>([]);
  const [query, setQuery] = useState('');
  const [answer, setAnswer] = useState<string | null>(null);
  const [listening, setListening] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [detectedCandidates, setDetectedCandidates] = useState<
    Array<{ class_name: string; position: string; confidence: number }>
  >([]);
  const [objectName, setObjectName] = useState('');
  const [position, setPosition] = useState('Center');
  const [sceneDesc, setSceneDesc] = useState('');
  const [userLabel, setUserLabel] = useState('');
  const [saveSnapshot, setSaveSnapshot] = useState(false);

  const stopCam = useCallback(() => {
    stopCameraStream(streamRef.current, videoRef.current);
    streamRef.current = null;
    setCameraOn(false);
  }, []);

  const loadRecent = useCallback(async () => {
    try {
      const res = await apiFetch('/api/memory/recent?limit=30');
      if (!res.ok) return;
      const data = (await res.json()) as { items: ObjectMemoryItem[] };
      setMemories(data.items ?? []);
    } catch {
      // ignore if offline
    }
  }, []);

  useEffect(() => {
    void loadRecent();
    const detach = attachCameraBackgroundRelease(stopCam);
    return () => {
      detach();
      stopCam();
    };
  }, [loadRecent, stopCam]);

  const runSearch = useCallback(async (qText: string) => {
    const clean = qText.trim();
    if (!clean) {
      setAnswer(null);
      void loadRecent();
      return;
    }
    unlockSpeech();
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await apiFetch(`/api/memory/search?q=${encodeURIComponent(clean)}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as { answer: string; matches: ObjectMemoryItem[] };
      setAnswer(data.answer);
      setMemories(data.matches ?? []);
      speak(data.answer);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not search memories.');
    } finally {
      setBusy(false);
    }
  }, [loadRecent]);

  useEffect(() => {
    if (initialQuery) {
      setQuery(initialQuery);
      void runSearch(initialQuery);
      onClearInitialQuery?.();
    }
  }, [initialQuery, onClearInitialQuery, runSearch]);

  const startCamera = async () => {
    setErrorMsg(null);
    try {
      stopCameraStream(streamRef.current, videoRef.current);
      const stream = await openCameraStream('environment', stopCam);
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

  const scanBlobForObjects = async (blob: Blob) => {
    setBusy(true);
    setErrorMsg(null);
    try {
      const form = new FormData();
      form.append('file', blob, 'memory.jpg');
      form.append('conf', '0.3');
      form.append('track', 'true');
      const res = await apiFetch('/api/detect', { method: 'POST', body: form });
      if (!res.ok) throw new Error('Detection failed');
      const data = (await res.json()) as {
        detections: Array<{ class_name: string; position: string; confidence: number }>;
      };
      setDetectedCandidates(data.detections ?? []);
      if (data.detections.length > 0) {
        const first = data.detections[0];
        setObjectName(first.class_name);
        setPosition(first.position);
        const names = data.detections.map((d) => d.class_name).slice(0, 3).join(', ');
        setSceneDesc(`${names} visible (${first.position.toLowerCase()})`);
      } else {
        setErrorMsg('No YOLO objects detected in this photo. You can type an item name manually.');
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Scan failed');
    } finally {
      setBusy(false);
    }
  };

  const scanFrameForObjects = async () => {
    if (!videoRef.current || !cameraOn) return;
    const blob = await captureVideoJpegBlob(videoRef.current, canvasRef.current, 640, 0.78);
    if (blob) await scanBlobForObjects(blob);
  };

  const handleSaveObservation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!memoryEnabled) {
      setErrorMsg('Personal Object Memory is currently disabled.');
      return;
    }
    if (!objectName.trim()) {
      setErrorMsg('Enter or scan an object name first.');
      return;
    }
    unlockSpeech();
    setBusy(true);
    setErrorMsg(null);

    const snapshot =
      saveSnapshot && cameraOn && videoRef.current
        ? captureVideoDataUrl(videoRef.current, canvasRef.current, 480, 0.7)
        : null;

    const topMatch = detectedCandidates.find(
      (c) => c.class_name.toLowerCase() === objectName.trim().toLowerCase()
    );

    try {
      const res = await apiFetch('/api/memory/save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          object: objectName.trim(),
          position: position || 'Center',
          scene: sceneDesc.trim() || `${objectName.trim()} observed at ${position.toLowerCase()}`,
          user_label: userLabel.trim(),
          snapshot_b64: snapshot,
          confidence: topMatch?.confidence ?? 0,
        }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const saved = (await res.json()) as ObjectMemoryItem;
      setMemories((prev) => [saved, ...prev]);
      const spoken = `Saved ${saved.object} observation${saved.user_label ? ` in ${saved.user_label}` : ''}.`;
      setAnswer(spoken);
      speak(spoken);
      setObjectName('');
      setSceneDesc('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not save observation.');
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (id: string) => {
    try {
      const res = await apiFetch(`/api/memory/${id}`, { method: 'DELETE' });
      if (res.ok) setMemories((prev) => prev.filter((m) => m.id !== id));
    } catch {
      // ignore
    }
  };

  const handleClearAll = async () => {
    try {
      const res = await apiFetch('/api/memory', { method: 'DELETE' });
      if (res.ok) {
        setMemories([]);
        setAnswer('All personal object memories have been deleted.');
      }
    } catch {
      // ignore
    }
  };

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-white/[0.08] bg-[#18232D] px-4 sm:px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-[#F29A4A]">
            Personal Object Memory
          </p>
          <h3 className="text-xl font-bold text-[#F4F5F6] mt-0.5">Find My Things</h3>
          <p className="text-xs sm:text-sm text-[#AAB6BF]">
            Remember user-approved object sightings and query where you last saw everyday items.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <button
            type="button"
            onClick={() => onToggleMemoryEnabled(!memoryEnabled)}
            className={`min-h-[40px] inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border font-medium transition-colors ${
              memoryEnabled
                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                : 'border-rose-500/40 bg-rose-500/10 text-rose-300'
            }`}
          >
            <Shield className="w-3.5 h-3.5" />
            {memoryEnabled ? 'Memory On' : 'Memory Off'}
          </button>
          <button
            type="button"
            onClick={() => void handleClearAll()}
            disabled={memories.length === 0}
            className="min-h-[40px] inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-white/10 bg-[#101820] hover:border-rose-500/50 text-rose-300 disabled:opacity-40"
          >
            <Trash2 className="w-3.5 h-3.5" /> Clear All
          </button>
        </div>
      </div>

      {/* Natural Language Query */}
      <div className="rounded-2xl border border-white/[0.08] bg-[#18232D] p-4 space-y-3">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void runSearch(query);
          }}
          className="flex gap-2"
        >
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Where did I last see my water bottle?"
            className="flex-1 min-w-0 px-4 py-3 rounded-xl bg-[#101820] border border-white/10 focus:border-[#F29A4A] outline-none text-sm text-[#F4F5F6]"
          />
          {isSpeechRecognitionSupported() && (
            <button
              type="button"
              onClick={() => {
                setListening(true);
                listenOnce(
                  (t) => {
                    setQuery(t);
                    void runSearch(t);
                  },
                  (e) => setErrorMsg(e),
                  () => setListening(false)
                );
              }}
              aria-label="Voice search memory"
              className={`min-w-[44px] min-h-[44px] px-3 rounded-xl border flex items-center justify-center ${
                listening ? 'bg-rose-600 border-rose-500 text-white' : 'bg-[#101820] border-white/10 text-[#F29A4A]'
              }`}
            >
              <Mic className="w-4 h-4" />
            </button>
          )}
          <button
            type="submit"
            disabled={busy}
            className="min-h-[44px] px-4 sm:px-5 rounded-xl bg-[#F29A4A] hover:bg-[#f5ad69] text-[#101820] font-semibold text-sm inline-flex items-center gap-1.5"
          >
            <Search className="w-4 h-4" />
            <span className="hidden xs:inline">Find</span>
          </button>
        </form>

        {answer && (
          <div className="rounded-xl border border-[#F29A4A]/40 bg-[#F29A4A]/10 p-3.5 flex items-start justify-between gap-3">
            <p className="text-sm text-[#F4F5F6] leading-relaxed">{answer}</p>
            <button
              type="button"
              onClick={() => speak(answer)}
              className="p-2 rounded-lg bg-[#101820] text-[#F29A4A] shrink-0"
              aria-label="Speak answer"
            >
              <Volume2 className="w-4 h-4" />
            </button>
          </div>
        )}
      </div>

      {errorMsg && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-950/40 px-4 py-3 text-xs text-rose-200 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      <div className="grid lg:grid-cols-[400px_1fr] gap-4 items-start">
        <form onSubmit={handleSaveObservation} className="rounded-2xl border border-white/[0.08] bg-[#18232D] p-4 space-y-3">
          <h4 className="text-xs font-bold uppercase tracking-[0.16em] text-[#F29A4A]">
            Save Approved Observation
          </h4>

          <div className="relative rounded-xl overflow-hidden border border-white/10 bg-[#101820] aspect-video">
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              className={`w-full h-full object-contain ${cameraOn ? 'block' : 'hidden'}`}
            />
            {!cameraOn && (
              <div className="absolute inset-0 flex flex-col items-center justify-center text-center p-4 gap-2">
                <CameraOff className="w-7 h-7 text-[#AAB6BF]" />
                <div className="flex flex-wrap justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => void startCamera()}
                    className="px-3.5 py-2 rounded-xl bg-[#F29A4A] text-[#101820] text-xs font-semibold inline-flex items-center gap-1.5"
                  >
                    <Camera className="w-3.5 h-3.5" /> Open Camera
                  </button>
                  <label className="px-3.5 py-2 rounded-xl bg-[#18232D] border border-white/15 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer">
                    <Upload className="w-3.5 h-3.5 text-[#A5B4FC]" /> Photo
                    <input
                      type="file"
                      accept="image/*"
                      capture="environment"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) void scanBlobForObjects(f);
                      }}
                      className="hidden"
                    />
                  </label>
                </div>
              </div>
            )}
          </div>

          {cameraOn && (
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => void scanFrameForObjects()}
                disabled={busy}
                className="flex-1 py-2.5 rounded-xl bg-[#F29A4A] text-[#101820] font-semibold text-xs"
              >
                Detect Objects in View
              </button>
              <button
                type="button"
                onClick={stopCam}
                className="px-3.5 py-2.5 rounded-xl bg-[#101820] border border-white/10 text-xs inline-flex items-center gap-1"
              >
                <Square className="w-3 h-3" /> Stop
              </button>
            </div>
          )}

          {detectedCandidates.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {detectedCandidates.slice(0, 6).map((c, idx) => (
                <button
                  key={`${c.class_name}-${idx}`}
                  type="button"
                  onClick={() => {
                    setObjectName(c.class_name);
                    setPosition(c.position);
                    setSceneDesc(`${c.class_name} observed at ${c.position.toLowerCase()}`);
                  }}
                  className="px-2.5 py-1 rounded-lg bg-[#F29A4A]/15 border border-[#F29A4A]/35 text-xs text-[#F29A4A] capitalize"
                >
                  {c.class_name} ({Math.round(c.confidence * 100)}%)
                </button>
              ))}
            </div>
          )}

          <input
            value={objectName}
            onChange={(e) => setObjectName(e.target.value)}
            placeholder="Object name (e.g. water bottle, keys)"
            required
            className="w-full px-3 py-2.5 rounded-xl bg-[#101820] border border-white/10 text-sm text-[#F4F5F6]"
          />

          <div className="grid grid-cols-2 gap-2">
            <select
              value={position}
              onChange={(e) => setPosition(e.target.value)}
              className="px-3 py-2.5 rounded-xl bg-[#101820] border border-white/10 text-xs text-[#F4F5F6]"
            >
              <option value="Center">Center</option>
              <option value="Left">Left</option>
              <option value="Right">Right</option>
              <option value="Center-Right">Center-Right</option>
              <option value="Center-Left">Center-Left</option>
            </select>
            <input
              value={userLabel}
              onChange={(e) => setUserLabel(e.target.value)}
              placeholder="Location (e.g. study room)"
              className="px-3 py-2.5 rounded-xl bg-[#101820] border border-white/10 text-xs text-[#F4F5F6]"
            />
          </div>

          <input
            value={sceneDesc}
            onChange={(e) => setSceneDesc(e.target.value)}
            placeholder="Scene note (e.g. bottle on study table)"
            className="w-full px-3 py-2.5 rounded-xl bg-[#101820] border border-white/10 text-xs text-[#F4F5F6]"
          />

          <label className="flex items-center gap-2 text-xs text-[#AAB6BF] cursor-pointer">
            <input
              type="checkbox"
              checked={saveSnapshot}
              onChange={(e) => setSaveSnapshot(e.target.checked)}
              className="accent-[#F29A4A]"
            />
            Include optional snapshot with this approved memory
          </label>

          <button
            type="submit"
            disabled={!memoryEnabled || busy}
            className="w-full py-3 rounded-xl bg-[#F29A4A] hover:bg-[#f5ad69] disabled:opacity-40 text-[#101820] font-semibold text-sm inline-flex items-center justify-center gap-2"
          >
            <BookmarkPlus className="w-4 h-4" /> Remember Observation
          </button>
        </form>

        <div className="rounded-2xl border border-white/[0.08] bg-[#18232D] p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h4 className="text-xs font-bold uppercase tracking-[0.16em] text-[#F29A4A]">
              Last-Seen Observations ({memories.length})
            </h4>
            <span className="text-[11px] text-[#AAB6BF]">
              Last observed (not guaranteed current)
            </span>
          </div>

          {memories.length === 0 ? (
            <p className="text-sm text-[#AAB6BF] py-8 text-center">
              No saved object observations yet.
            </p>
          ) : (
            <ul className="grid sm:grid-cols-2 gap-3 max-h-[540px] overflow-y-auto pr-1">
              {memories.map((m) => (
                <li key={m.id} className="rounded-xl border border-white/[0.08] bg-[#101820] p-3.5 space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="font-bold text-sm text-[#F4F5F6] capitalize">{m.object}</p>
                      <p className="text-[11px] text-[#AAB6BF] flex items-center gap-1 mt-0.5">
                        <Clock className="w-3 h-3" /> {new Date(m.timestamp).toLocaleString()}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleDelete(m.id)}
                      aria-label={`Delete ${m.object} memory`}
                      className="min-w-[34px] min-h-[34px] flex items-center justify-center rounded-lg text-[#AAB6BF] hover:text-rose-400 hover:bg-white/5"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>

                  {m.snapshot_b64 && (
                    <img
                      src={m.snapshot_b64}
                      alt={`${m.object} snapshot`}
                      className="w-full h-28 object-cover rounded-lg border border-white/10"
                    />
                  )}

                  <p className="text-xs text-[#F4F5F6] leading-relaxed">{m.scene}</p>
                  <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#AAB6BF]">
                    <span className="px-2 py-0.5 rounded bg-[#18232D] border border-white/10">
                      Position: {m.position}
                    </span>
                    {m.user_label && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#F29A4A]/15 text-[#F29A4A]">
                        <MapPin className="w-3 h-3" /> {m.user_label}
                      </span>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
