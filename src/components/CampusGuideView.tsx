import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  CameraOff,
  Compass,
  FlaskConical,
  Loader2,
  Navigation,
  Plus,
  QrCode,
  Square,
  Trash2,
  Upload,
  Volume2,
} from 'lucide-react';
import type { CampusLocation } from '../types';
import { apiFetch, apiUrl } from '../lib/api';
import { attachCameraBackgroundRelease, captureVideoJpegBlob, openCameraStream, stopCameraStream } from '../lib/camera';
import { speak, unlockSpeech } from '../lib/speech';

interface RouteStep {
  from_id: string;
  from_name: string;
  to_id: string;
  to_name: string;
  instruction: string;
}

interface IdentifyResult {
  detected: boolean;
  marker_type: string | null;
  raw_value: string | null;
  location: CampusLocation | null;
  route: RouteStep[];
  spoken: string;
  experimental_notice: string;
}

export default function CampusGuideView() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(document.createElement('canvas'));
  const streamRef = useRef<MediaStream | null>(null);

  const [locations, setLocations] = useState<CampusLocation[]>([]);
  const [destinationId, setDestinationId] = useState<string>('');
  const [cameraOn, setCameraOn] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<IdentifyResult | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Admin configurator
  const [showAdmin, setShowAdmin] = useState(false);
  const [adminMarkerId, setAdminMarkerId] = useState(6);
  const [adminName, setAdminName] = useState('');
  const [adminDesc, setAdminDesc] = useState('');
  const [adminNeighborId, setAdminNeighborId] = useState('');
  const [adminInstruction, setAdminInstruction] = useState('');

  const loadLocations = useCallback(async () => {
    try {
      const res = await apiFetch('/api/campus/locations');
      if (!res.ok) return;
      const data = (await res.json()) as { locations: CampusLocation[] };
      const list = data.locations ?? [];
      setLocations(list);
      if (!destinationId && list.length > 0) {
        const lab = list.find((l) => l.name.toLowerCase().includes('computer'));
        setDestinationId(lab?.id ?? list[0].id);
      }
    } catch {
      // ignore if offline
    }
  }, [destinationId]);

  useEffect(() => {
    void loadLocations();
    const detach = attachCameraBackgroundRelease(() => {
      stopCameraStream(streamRef.current, videoRef.current);
      streamRef.current = null;
      setCameraOn(false);
    });
    return () => {
      detach();
      stopCameraStream(streamRef.current, videoRef.current);
    };
  }, [loadLocations]);

  const startCam = async () => {
    unlockSpeech();
    setErrorMsg(null);
    try {
      stopCameraStream(streamRef.current, videoRef.current);
      const stream = await openCameraStream('environment', () => {
        stopCameraStream(streamRef.current, videoRef.current);
        streamRef.current = null;
        setCameraOn(false);
      });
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

  const scanBlob = async (blob: Blob) => {
    unlockSpeech();
    setBusy(true);
    setErrorMsg(null);
    try {
      const form = new FormData();
      form.append('file', blob, 'marker.jpg');
      if (destinationId) form.append('destination_id', destinationId);
      const res = await apiFetch('/api/campus/identify-marker', { method: 'POST', body: form });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as IdentifyResult;
      setResult(data);
      speak(data.spoken);
    } catch {
      setErrorMsg('Marker scan failed. Check FastAPI backend connection.');
    } finally {
      setBusy(false);
    }
  };

  const handleScanFrame = async () => {
    if (!videoRef.current || !cameraOn) return;
    const blob = await captureVideoJpegBlob(videoRef.current, canvasRef.current, 960, 0.85);
    if (blob) await scanBlob(blob);
  };

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) await scanBlob(file);
  };

  const handleSaveLocation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adminName.trim()) return;
    setErrorMsg(null);
    try {
      const neighbors =
        adminNeighborId && adminInstruction.trim()
          ? [{ target_id: adminNeighborId, instruction: adminInstruction.trim() }]
          : [];
      const res = await apiFetch('/api/campus/locations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          marker_id: adminMarkerId,
          name: adminName.trim(),
          description: adminDesc.trim(),
          neighbors,
        }),
      });
      if (!res.ok) throw new Error('Save failed');
      setAdminName('');
      setAdminDesc('');
      setAdminInstruction('');
      await loadLocations();
    } catch {
      setErrorMsg('Could not save campus waypoint.');
    }
  };

  const handleDeleteLocation = async (id: string) => {
    try {
      const res = await apiFetch(`/api/campus/locations/${id}`, { method: 'DELETE' });
      if (res.ok) await loadLocations();
    } catch {
      // ignore
    }
  };

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-white/10 bg-[#111622] px-5 py-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <p className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.18em] text-orange-400">
            <FlaskConical className="w-3.5 h-3.5" /> Experimental Indoor Guidance
          </p>
          <h3 className="text-xl font-bold text-white mt-0.5">Campus Indoor Guide</h3>
          <p className="text-xs sm:text-sm text-slate-400">
            OpenCV ArUco (DICT_4X4_50) &amp; QR waypoint detection with verified graph-based corridor directions.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setShowAdmin((v) => !v)}
          className="px-3.5 py-2 rounded-xl bg-[#161c28] border border-white/10 hover:border-orange-500/50 text-xs font-medium text-orange-300"
        >
          {showAdmin ? 'Hide Admin Config' : 'Configure Markers & Routes'}
        </button>
      </div>

      <div className="grid lg:grid-cols-[1fr_380px] gap-4 items-start">
        <section className="space-y-3">
          <div className="rounded-2xl border border-white/10 bg-[#111622] p-4 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center gap-3">
              <label className="flex-1 text-xs space-y-1">
                <span className="text-slate-400 block">Destination Waypoint</span>
                <select
                  value={destinationId}
                  onChange={(e) => setDestinationId(e.target.value)}
                  className="w-full px-3 py-2.5 rounded-xl bg-[#0b0e14] border border-white/10 text-sm"
                >
                  {locations.map((loc) => (
                    <option key={loc.id} value={loc.id}>
                      {loc.name} (Marker #{loc.marker_id})
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div className="relative rounded-xl overflow-hidden border border-white/10 bg-[#080b10] aspect-video">
              <video
                ref={videoRef}
                autoPlay
                playsInline
                muted
                className={`w-full h-full object-contain ${cameraOn ? 'block' : 'hidden'}`}
              />
              {!cameraOn && (
                <div className="absolute inset-0 flex flex-col items-center justify-center text-center p-6">
                  <QrCode className="w-10 h-10 text-orange-400 mb-3" />
                  <p className="text-xs sm:text-sm text-slate-300 max-w-md">
                    {errorMsg || 'Point the camera at a Campus ArUco marker or QR waypoint, or upload a marker image.'}
                  </p>
                  <div className="mt-4 flex flex-wrap justify-center gap-2">
                    <button
                      type="button"
                      onClick={() => void startCam()}
                      className="px-4 py-2.5 rounded-xl bg-orange-500 text-slate-950 font-semibold text-xs sm:text-sm inline-flex items-center gap-1.5"
                    >
                      <Camera className="w-4 h-4" /> Start Scanner
                    </button>
                    <label className="px-4 py-2.5 rounded-xl bg-[#161c28] border border-white/15 text-xs sm:text-sm inline-flex items-center gap-1.5 cursor-pointer">
                      <Upload className="w-4 h-4 text-orange-400" /> Upload Marker
                      <input type="file" accept="image/*" capture="environment" onChange={handleUpload} className="hidden" />
                    </label>
                  </div>
                </div>
              )}
            </div>

            {cameraOn && (
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleScanFrame()}
                  className="px-5 py-2.5 rounded-xl bg-orange-500 text-slate-950 font-semibold text-sm inline-flex items-center gap-2"
                >
                  {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Compass className="w-4 h-4" />}
                  Identify Marker &amp; Route
                </button>
                <button
                  type="button"
                  onClick={() => {
                    stopCameraStream(streamRef.current, videoRef.current);
                    streamRef.current = null;
                    setCameraOn(false);
                  }}
                  className="px-4 py-2.5 rounded-xl bg-[#161c28] border border-white/10 text-sm inline-flex items-center gap-1.5"
                >
                  <Square className="w-4 h-4" /> Stop
                </button>
              </div>
            )}
          </div>

          {showAdmin && (
            <form onSubmit={handleSaveLocation} className="rounded-2xl border border-orange-500/30 bg-[#111622] p-4 space-y-3">
              <h4 className="text-xs font-bold uppercase tracking-[0.16em] text-orange-400">
                Admin: Configure Campus Markers &amp; Routes
              </h4>
              <div className="grid sm:grid-cols-3 gap-2">
                <input
                  type="number"
                  min={0}
                  max={49}
                  value={adminMarkerId}
                  onChange={(e) => setAdminMarkerId(Number(e.target.value))}
                  placeholder="ArUco ID (0-49)"
                  className="px-3 py-2 rounded-xl bg-[#0b0e14] border border-white/10 text-xs"
                />
                <input
                  required
                  value={adminName}
                  onChange={(e) => setAdminName(e.target.value)}
                  placeholder="Location name (e.g. Seminar Hall)"
                  className="sm:col-span-2 px-3 py-2 rounded-xl bg-[#0b0e14] border border-white/10 text-xs"
                />
              </div>
              <input
                value={adminDesc}
                onChange={(e) => setAdminDesc(e.target.value)}
                placeholder="Description"
                className="w-full px-3 py-2 rounded-xl bg-[#0b0e14] border border-white/10 text-xs"
              />
              <div className="grid sm:grid-cols-2 gap-2">
                <select
                  value={adminNeighborId}
                  onChange={(e) => setAdminNeighborId(e.target.value)}
                  className="px-3 py-2 rounded-xl bg-[#0b0e14] border border-white/10 text-xs"
                >
                  <option value="">Connect to waypoint (optional)</option>
                  {locations.map((loc) => (
                    <option key={loc.id} value={loc.id}>{loc.name}</option>
                  ))}
                </select>
                <input
                  value={adminInstruction}
                  onChange={(e) => setAdminInstruction(e.target.value)}
                  placeholder="Corridor instruction"
                  className="px-3 py-2 rounded-xl bg-[#0b0e14] border border-white/10 text-xs"
                />
              </div>
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-orange-500 text-slate-950 font-semibold text-xs inline-flex items-center gap-1.5"
              >
                <Plus className="w-3.5 h-3.5" /> Save Waypoint
              </button>
            </form>
          )}
        </section>

        <aside className="space-y-4">
          <div className="rounded-2xl border border-white/10 bg-[#111622] p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-bold uppercase tracking-[0.16em] text-orange-400">
                Guidance Output
              </h4>
              {result?.spoken && (
                <button
                  type="button"
                  onClick={() => speak(result.spoken)}
                  className="p-1.5 rounded-lg bg-[#161c28] border border-white/10 text-orange-300"
                  aria-label="Speak route"
                >
                  <Volume2 className="w-4 h-4" />
                </button>
              )}
            </div>

            <div className="rounded-xl bg-[#0b0e14] border border-white/10 p-3.5">
              <p className="text-sm text-slate-100 leading-relaxed">
                {result?.spoken || 'Scan an ArUco marker (0–5) or QR waypoint to hear verified corridor directions.'}
              </p>
            </div>

            {result?.route && result.route.length > 0 && (
              <ol className="space-y-2">
                {result.route.map((step, idx) => (
                  <li key={idx} className="rounded-xl bg-[#161c28] border border-white/[0.08] p-3 text-xs flex items-start gap-2">
                    <Navigation className="w-4 h-4 text-orange-400 shrink-0 mt-0.5" />
                    <div>
                      <p className="font-semibold text-white">
                        {step.from_name} → {step.to_name}
                      </p>
                      <p className="text-slate-300 mt-0.5">{step.instruction}</p>
                    </div>
                  </li>
                ))}
              </ol>
            )}
          </div>

          <div className="rounded-2xl border border-white/10 bg-[#111622] p-4 space-y-2.5">
            <h4 className="text-xs font-bold uppercase tracking-[0.16em] text-orange-400">
              Configured Campus Markers
            </h4>
            <ul className="space-y-2 max-h-64 overflow-y-auto">
              {locations.map((loc) => (
                <li key={loc.id} className="rounded-xl bg-[#161c28] border border-white/[0.06] px-3 py-2 text-xs flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-semibold text-white truncate">
                      #{loc.marker_id} · {loc.name}
                    </p>
                    <p className="text-[11px] text-slate-400 truncate">{loc.qr_code}</p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <a
                      href={apiUrl(`/api/campus/marker-image/${loc.marker_id}`)}
                      target="_blank"
                      rel="noreferrer"
                      className="px-2 py-1 rounded bg-[#0b0e14] border border-white/10 text-[11px] text-orange-300 hover:border-orange-400"
                    >
                      PNG
                    </a>
                    <button
                      type="button"
                      onClick={() => void handleDeleteLocation(loc.id)}
                      className="p-1 text-slate-400 hover:text-rose-400"
                      aria-label={`Delete ${loc.name}`}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        </aside>
      </div>
    </div>
  );
}
